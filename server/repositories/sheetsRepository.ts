import { execSync } from "node:child_process";
import type { sheets_v4 } from "googleapis";
import { ProxyAgent, setGlobalDispatcher } from "undici";
import { config } from "../config.js";

function detectProxyUrl(): string | undefined {
  const envProxy =
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.HTTP_PROXY ||
    process.env.http_proxy;
  if (envProxy && envProxy.trim()) {
    return envProxy.trim();
  }

  if (process.platform === "win32") {
    try {
      const enabledOut = execSync(
        'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyEnable',
        { encoding: "utf8", timeout: 2000 }
      );
      if (/ProxyEnable\s+REG_DWORD\s+0x1/i.test(enabledOut)) {
        const serverOut = execSync(
          'reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings" /v ProxyServer',
          { encoding: "utf8", timeout: 2000 }
        );
        const match = serverOut.match(/ProxyServer\s+REG_SZ\s+(\S+)/i);
        if (match?.[1]) {
          const raw = match[1].trim();
          return raw.startsWith("http") ? raw : `http://${raw}`;
        }
      }
    } catch {
      // ignora caso não haja proxy configurado no registro
    }
  }

  return undefined;
}

const detectedProxy = detectProxyUrl();
if (detectedProxy) {
  try {
    setGlobalDispatcher(new ProxyAgent(detectedProxy));
    console.log(`[API Node.js] Proxy corporativo detectado: ${detectedProxy}`);
  } catch (err) {
    console.warn("[API Node.js] Falha ao configurar ProxyAgent:", err);
  }
}

export const SHEETS = {
  DIRETORIAS: "diretorias",
  GERENCIAS: "gerencias",
  PERIODOS: "periodos",
  CODIGOS_ACESSO: "codigos_acesso",
  SOLICITACOES: "solicitacoes",
  SERVICOS: "servicos",
  SERVICOS_CATALOGO: "servicos_catalogo",
  ITENS_CATALOGO: "itens_catalogo",
  LOGS: "logs_atividades",
  LOGS_ORCAMENTARIOS: "log_orcamentario",
  ADMIN_CONFIG: "admin_config",
  RESTRICOES: "restricoes_atividades",
  FUNCIONARIOS: "funcionarios",
} as const;

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const READ_CACHE_ACTIONS = new Set([
  "getDiretorias",
  "getGerencias",
  "getFuncionarios",
  "getPeriodos",
  "getItensCatalogo",
  "getServicosCatalogo",
  "getAdminConfig",
  "getRestricoesAtividades",
  "getSpreadsheetInfo",
]);

class SheetsRepository {
  private cache = new Map<string, CacheEntry>();
  private writeQueue: Promise<unknown> = Promise.resolve();
  private sheetsClient: sheets_v4.Sheets | null = null;

  public isServiceAccountConfigured(): boolean {
    return Boolean(
      config.googleServiceAccountEmail &&
        config.googlePrivateKey &&
        config.googleSpreadsheetId
    );
  }

  public getActiveDriver(): "sheets-api-v4" | "apps-script-bridge" {
    return this.isServiceAccountConfigured()
      ? "sheets-api-v4"
      : "apps-script-bridge";
  }

  private async getGoogleSheetsClient(): Promise<sheets_v4.Sheets> {
    if (this.sheetsClient) return this.sheetsClient;
    const { google } = await import("googleapis");
    const auth = new google.auth.JWT({
      email: config.googleServiceAccountEmail,
      key: config.googlePrivateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });
    this.sheetsClient = google.sheets({ version: "v4", auth });
    return this.sheetsClient;
  }

  /**
   * Lê todas as linhas de uma aba diretamente via Google Sheets API v4
   * usando a linha 1 como cabeçalho de chaves.
   */
  public async readSheetDirect(
    sheetName: string
  ): Promise<Record<string, unknown>[]> {
    const sheets = await this.getGoogleSheetsClient();
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: config.googleSpreadsheetId,
      range: `${sheetName}!A1:ZZ`,
    });

    const rows = res.data.values || [];
    if (rows.length <= 1) return [];

    const headers = rows[0].map((h) => String(h || "").trim());
    return rows.slice(1).map((row) => {
      const obj: Record<string, unknown> = {};
      headers.forEach((header, idx) => {
        if (header) {
          obj[header] = row[idx] !== undefined ? row[idx] : "";
        }
      });
      return obj;
    });
  }

  public invalidateCache(prefix?: string): void {
    if (!prefix) {
      this.cache.clear();
      return;
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  private buildCacheKey(
    action: string,
    params: Record<string, unknown>
  ): string {
    const sorted = Object.keys(params)
      .sort()
      .map((k) => `${k}=${String(params[k])}`)
      .join("&");
    return `${action}?${sorted}`;
  }

  public async getAction<T = unknown>(
    action: string,
    params: Record<string, string | number | boolean | undefined | null> = {},
    options: { skipCache?: boolean } = {}
  ): Promise<T> {
    const cacheable = !options.skipCache && READ_CACHE_ACTIONS.has(action);
    const cacheKey = this.buildCacheKey(action, params);

    if (cacheable) {
      const cached = this.cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        console.log(`[Sheets] CACHE HIT ${action}`);
        return cached.data as T;
      }
    }

    console.log(`[Sheets] GET ${action}`);
    const result = await this.executeAppsScriptGet<T>(action, params);

    if (cacheable) {
      this.cache.set(cacheKey, {
        data: result,
        expiresAt: Date.now() + config.cacheTtlMs,
      });
    }

    return result;
  }

  public async postAction<T = unknown>(
    action: string,
    payload: Record<string, unknown> = {}
  ): Promise<T> {
    console.log(`[Sheets] POST ${action}`);
    // Serializa escritas para evitar condição de corrida na planilha
    const task = this.writeQueue.then(() =>
      this.executeAppsScriptPost<T>(action, payload)
    );
    this.writeQueue = task.catch(() => undefined);

    const result = await task;
    this.invalidateCache();
    return result;
  }

  private async executeAppsScriptGet<T>(
    action: string,
    params: Record<string, string | number | boolean | undefined | null>,
    retryCount = 0
  ): Promise<T> {
    if (!config.googleScriptUrl) {
      throw new Error("GOOGLE_SCRIPT_URL não configurado no servidor.");
    }

    const url = new URL(config.googleScriptUrl);
    url.searchParams.set("action", action);

    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null) {
        url.searchParams.set(key, String(val));
      }
    });

    const response = await fetch(url.toString(), { method: "GET" });

    if (!response.ok) {
      if (
        (response.status === 429 || response.status >= 500) &&
        retryCount < 2
      ) {
        await new Promise((r) => setTimeout(r, 400 * (retryCount + 1)));
        return this.executeAppsScriptGet<T>(action, params, retryCount + 1);
      }
      throw new Error(
        `Erro HTTP no Google Sheets (${action}): ${response.status} ${response.statusText}`
      );
    }

    const rawText = await response.text();
    let parsed: { success?: boolean; error?: string; data?: T };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Resposta inválida do Google Sheets (${action}): ${rawText.slice(0, 160)}`
      );
    }

    if (parsed && parsed.success === false) {
      throw new Error(parsed.error || `Erro ao executar ${action}`);
    }

    return (parsed.data !== undefined ? parsed.data : parsed) as T;
  }

  private async executeAppsScriptPost<T>(
    action: string,
    payload: Record<string, unknown>,
    retryCount = 0
  ): Promise<T> {
    if (!config.googleScriptUrl) {
      throw new Error("GOOGLE_SCRIPT_URL não configurado no servidor.");
    }

    const response = await fetch(config.googleScriptUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action, ...payload }),
    });

    if (!response.ok) {
      if (
        (response.status === 429 || response.status >= 500) &&
        retryCount < 3
      ) {
        await new Promise((r) => setTimeout(r, 500 * (retryCount + 1)));
        return this.executeAppsScriptPost<T>(action, payload, retryCount + 1);
      }
      throw new Error(
        `Erro HTTP no Google Sheets (${action}): ${response.status} ${response.statusText}`
      );
    }

    const rawText = await response.text();
    let parsed: { success?: boolean; error?: string; data?: T };
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Resposta inválida do Google Sheets (${action}): ${rawText.slice(0, 160)}`
      );
    }

    if (parsed && parsed.success === false) {
      const msg = String(parsed.error || "");
      const isLockError =
        msg.toLowerCase().includes("ocupado") ||
        msg.toLowerCase().includes("lock") ||
        msg.toLowerCase().includes("timeout");
      if (isLockError && retryCount < 3) {
        await new Promise((r) => setTimeout(r, 500 * (retryCount + 1)));
        return this.executeAppsScriptPost<T>(action, payload, retryCount + 1);
      }
      throw new Error(msg || `Erro ao executar ${action}`);
    }

    return (parsed.data !== undefined ? parsed.data : parsed) as T;
  }
}

export const sheetsRepository = new SheetsRepository();

