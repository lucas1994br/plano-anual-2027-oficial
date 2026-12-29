// deno-lint-ignore-file no-explicit-any

const API_BASE_URL = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || "/api"
).replace(/\/+$/, "");

export const GOOGLE_SPREADSHEET_URL =
  (import.meta.env.VITE_GOOGLE_SPREADSHEET_URL as string | undefined)?.trim() ||
  "https://docs.google.com/spreadsheets/d/1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc/edit?gid=604009512#gid=604009512";

export const GOOGLE_SPREADSHEET_ID =
  (import.meta.env.VITE_GOOGLE_SPREADSHEET_ID as string | undefined)?.trim() ||
  "1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc";

export const GOOGLE_SPREADSHEET_GID =
  (import.meta.env.VITE_GOOGLE_SPREADSHEET_GID as string | undefined)?.trim() ||
  "604009512";

/**
 * Retorna o link completo da Planilha Google apontando para a aba desejada (ou padrão gid=604009512)
 */
export function getSpreadsheetUrl(gid?: string | number): string {
  const targetGid = gid !== undefined ? String(gid) : GOOGLE_SPREADSHEET_GID;
  return `https://docs.google.com/spreadsheets/d/${GOOGLE_SPREADSHEET_ID}/edit?gid=${targetGid}#gid=${targetGid}`;
}

/**
 * Abre a Planilha Google oficial em uma nova aba do navegador com segurança
 */
export function openOfficialSpreadsheet(gid?: string | number): void {
  if (typeof window !== "undefined") {
    const url = getSpreadsheetUrl(gid);
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export const isGoogleSheetsActive = (): boolean => true;

/**
 * Executa uma requisição GET através do Back-end Node.js (/api/sheets/:action)
 */
export async function gsGet<T = any>(
  action: string,
  params: Record<string, string | number | boolean | undefined | null> = {}
): Promise<T> {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null) {
      searchParams.set(key, String(val));
    }
  });

  const qs = searchParams.toString();
  const endpoint = `${API_BASE_URL}/sheets/${encodeURIComponent(action)}${qs ? `?${qs}` : ""}`;

  const response = await fetch(endpoint, {
    method: "GET",
    credentials: "include",
  });

  const rawText = await response.text();
  let data: any;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error(`Resposta inválida do servidor Node.js (${action}): ${rawText.slice(0, 160)}`);
  }

  if (!response.ok || (data && data.success === false)) {
    throw new Error(data?.error || `Erro HTTP no servidor (${response.status})`);
  }

  return data.data !== undefined ? data.data : data;
}

/**
 * Executa uma requisição POST através do Back-end Node.js (/api/sheets/:action)
 */
export async function gsPost<T = any>(
  action: string,
  payload: Record<string, any> = {},
  retryCount: number = 0
): Promise<T> {
  const endpoint = `${API_BASE_URL}/sheets/${encodeURIComponent(action)}`;

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });

    const rawText = await response.text();
    let data: any;
    try {
      data = JSON.parse(rawText);
    } catch {
      if (retryCount < 1) {
        await new Promise((res) => setTimeout(res, 400));
        return gsPost<T>(action, payload, retryCount + 1);
      }
      throw new Error(`Resposta inválida do servidor Node.js (${action}): ${rawText.slice(0, 160)}`);
    }

    if (!response.ok || (data && data.success === false)) {
      throw new Error(data?.error || `Erro retornado pelo servidor (${response.status})`);
    }

    return data.data !== undefined ? data.data : data;
  } catch (err: any) {
    if (
      retryCount < 1 &&
      (err.message?.includes("Failed to fetch") ||
        err.message?.includes("NetworkError") ||
        err.message?.includes("Load failed"))
    ) {
      await new Promise((res) => setTimeout(res, 500));
      return gsPost<T>(action, payload, retryCount + 1);
    }
    throw err;
  }
}

// ================= MÉTODOS DE ALTO NÍVEL =================

// Diretorias e Gerências
export const gsGetDiretorias = () => gsGet("getDiretorias");
export const gsGetGerencias = (diretoria_id?: string) =>
  gsGet("getGerencias", { diretoria_id });
export const gsGetFuncionarios = () => gsGet("getFuncionarios");

// Períodos
export const gsGetPeriodos = () => gsGet("getPeriodos");
export const gsCreatePeriodo = (periodo: any) => gsPost("createPeriodo", { periodo });
export const gsUpdatePeriodo = (id: string, updates: any) =>
  gsPost("updatePeriodo", { id, updates });

// Códigos de Acesso (valida no back-end Node.js e grava sessão HttpOnly)
export const gsValidateAccessCode = async (
  code: string,
  scope: string,
  diretoria_id?: string,
  gerencia_id?: string
) => {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ code, scope, diretoria_id, gerencia_id }),
  });
  const data = await response.json();
  if (!response.ok || data?.success === false) {
    throw new Error(data?.error || `Erro ao validar código de acesso (${response.status})`);
  }
  return data.data !== undefined ? data.data : data;
};

// Solicitações (Aquisições)
export const gsGetSolicitacoes = (filters?: {
  gerencia_id?: string;
  diretoria_id?: string;
  periodo_id?: string;
  status?: string;
}) => gsGet("getSolicitacoes", filters);

export const gsGetSolicitacoesCountByDiretoria = () =>
  gsGet<Record<string, number>>("getSolicitacoesCountByDiretoria");

export const gsCreateSolicitacao = (solicitacao: any) =>
  gsPost("createSolicitacao", { solicitacao });

export const gsUpdateSolicitacao = (id: string, updates: any) =>
  gsPost("updateSolicitacao", { id, updates });

export const gsDeleteSolicitacao = (id: string) =>
  gsPost("deleteSolicitacao", { id });

export const gsDeleteSolicitacoesBulk = (ids: string[]) =>
  gsPost("deleteSolicitacoesBulk", { ids });

export const gsUpdateSolicitacaoStatus = (
  id: string,
  status: string,
  justificativa_rejeicao?: string
) => gsPost("updateSolicitacaoStatus", { id, status, justificativa_rejeicao });

export const gsUpdateSolicitacaoStatusBulk = (
  ids: string[],
  status: string,
  justificativa_rejeicao?: string
) => gsPost("updateSolicitacaoStatusBulk", { ids, status, justificativa_rejeicao });

export const gsUpdateSolicitacoesBulkData = (items: any[]) =>
  gsPost("updateSolicitacoesBulkData", { items });

export const gsTransferirSolicitacoesParaGerenciaBulk = (
  ids: string[],
  gerencia_id: string,
  diretoria_id: string
) => gsPost("transferirSolicitacoesParaGerenciaBulk", { ids, gerencia_id, diretoria_id });

// Serviços
export const gsGetServicos = (filters?: {
  gerencia_id?: string;
  diretoria_id?: string;
  periodo_id?: string;
  status?: string;
}) => gsGet("getServicos", filters);

export const gsCreateServico = (servico: any) =>
  gsPost("createServico", { servico });

export const gsUpdateServico = (id: string, updates: any) =>
  gsPost("updateServico", { id, updates });

export const gsDeleteServico = (id: string) =>
  gsPost("deleteServico", { id });

export const gsDeleteServicosBulk = (ids: string[]) =>
  gsPost("deleteServicosBulk", { ids });

export const gsUpdateServicoStatusBulk = (
  ids: string[],
  status: string,
  justificativa_rejeicao?: string
) => gsPost("updateServicoStatusBulk", { ids, status, justificativa_rejeicao });

export const gsUpdateServicosBulkData = (items: any[]) =>
  gsPost("updateServicosBulkData", { items });

export const gsTransferirServicosParaGerenciaBulk = (
  ids: string[],
  gerencia_id: string,
  diretoria_id: string,
  unidade_demandante?: string
) => gsPost("transferirServicosParaGerenciaBulk", { ids, gerencia_id, diretoria_id, unidade_demandante });

// Serviços Catálogo
export const gsGetServicosCatalogo = (gerencia_id?: string) =>
  gsGet("getServicosCatalogo", { gerencia_id });

export const gsCreateServicoCatalogo = (servico: any) =>
  gsPost("createServicoCatalogo", { servico });

export const gsUpdateServicoCatalogo = (id: string, updates: any) =>
  gsPost("updateServicoCatalogo", { id, updates });

export const gsDeleteServicoCatalogo = (id: string, item?: number) =>
  gsPost("deleteServicoCatalogo", { id, ...(item !== undefined && item !== null ? { item } : {}) });

export const gsDeleteServicosCatalogoBulk = (ids: string[], items?: number[]) =>
  gsPost("deleteServicosCatalogoBulk", { ids, ...(items && items.length > 0 ? { items } : {}) });

export const gsUpdateServicosCatalogoBulk = (items: any[]) =>
  gsPost("updateServicosCatalogoBulk", { items });

// Itens Catálogo (Materiais)

export const gsGetItensCatalogo = () => gsGet("getItensCatalogo");
export const gsCreateItemCatalogo = (item: any) =>
  gsPost("createItemCatalogo", { item });
export const gsUpdateItemCatalogo = (id: string, updates: any) =>
  gsPost("updateItemCatalogo", { id, updates });
export const gsDeleteItemCatalogo = (id: string, codigo?: number) =>
  gsPost("deleteItemCatalogo", { id, ...(codigo !== undefined && codigo !== null ? { codigo } : {}) });
export const gsDeleteItensCatalogoBulk = (ids: string[], codigos?: number[]) =>
  gsPost("deleteItensCatalogoBulk", { ids, ...(codigos && codigos.length > 0 ? { codigos } : {}) });
export const gsUpdateItensCatalogoBulk = (items: any[]) =>
  gsPost("updateItensCatalogoBulk", { items });

// Admin Config
export const gsGetAdminConfig = () => gsGet("getAdminConfig");
export const gsSaveAdminConfig = (chave: string, valor: any) =>
  gsPost("saveAdminConfig", { chave, valor });

// Logs Atividades
export const gsGetLogsAtividades = (lixeira = false) =>
  gsGet("getLogsAtividades", { lixeira });

export const gsRegistrarLogAtividade = (
  matricula: string,
  acao: string,
  tabelaAfetada: string,
  registroId: string,
  detalhes?: any
) => gsPost("registrarLog", { matricula, acao, tabelaAfetada, registroId, detalhes });

export const gsDeleteLogAtividade = (id: string) =>
  gsPost("deleteLogAtividade", { id });

export const gsDeleteLogsAtividadeBulk = (ids: string[]) =>
  gsPost("deleteLogsAtividadeBulk", { ids });

export const gsRestoreLogAtividade = (id: string) =>
  gsPost("restoreLogAtividade", { id });

export const gsRestoreLogsAtividadeBulk = (ids: string[]) =>
  gsPost("restoreLogsAtividadeBulk", { ids });

export const gsHardDeleteLogsAtividadeBulk = (ids: string[]) =>
  gsPost("hardDeleteLogsAtividadeBulk", { ids });

// Logs Orçamentários (Trilha Financeira)
export const gsGetLogsOrcamentarios = () => gsGet("getLogsOrcamentarios");

export const gsRegistrarLogOrcamentario = (log: any) =>
  gsPost("registrarLogOrcamentario", { log });

export const gsRegistrarLogsOrcamentariosBulk = (logs: any[]) =>
  gsPost("registrarLogsOrcamentariosBulk", { logs });

export const gsDeleteLogsOrcamentarioBulk = (ids: string[]) =>
  gsPost("deleteLogOrcamentarioBulk", { ids });

// Restrições de Atividades
export const gsGetRestricoesAtividades = () => gsGet("getRestricoesAtividades");

export const gsCreateRestricaoAtividade = (restricao: any) =>
  gsPost("createRestricaoAtividade", { restricao });

export const gsCreateRestricoesAtividadesBulk = (restricoes: any[]) =>
  gsPost("createRestricoesAtividadesBulk", { restricoes });

export const gsUpdateRestricaoAtividade = (id: string, updates: any) =>
  gsPost("updateRestricaoAtividade", { id, updates });

export const gsToggleRestricaoAtividade = (id: string, status: string) =>
  gsPost("toggleRestricaoAtividade", { id, status });

export const gsDeleteRestricaoAtividade = (id: string) =>
  gsPost("deleteRestricaoAtividade", { id });

export const gsDeleteRestricoesAtividadesBulk = (ids: string[]) =>
  gsPost("deleteRestricoesAtividadesBulk", { ids });

// Carga em lote genérica
export const gsBulkInsert = (sheet: string, items: any[]) =>
  gsPost("bulkInsert", { sheet, items });

// Metadados da Planilha e Abas por GID
export const gsGetSpreadsheetInfo = () => gsGet("getSpreadsheetInfo");

export const gsGetDataByGid = (gid?: string | number) =>
  gsGet("getDataByGid", { gid: gid !== undefined ? String(gid) : GOOGLE_SPREADSHEET_GID });
