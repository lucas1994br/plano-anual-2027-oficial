// deno-lint-ignore-file no-explicit-any
import { supabase } from "./supabaseClient.ts";
export { supabase };
import * as gs from "./googleSheetsClient.ts";
import { buildTransferOriginTag, mergeTransferOriginIntoObservacao, stripTransferOriginTags, TransferOriginType } from "./transferOrigin.ts";
import { isNovoServicoRecord } from "./categoriaAdmin.ts";
import { buildCatalogSignature, buildCatalogUniqueSignatureMap, hasValidMaterialIdentification, isMeaningfulMaterialText, resolveSolicitacaoMaterial } from "./materialIdentification.ts";

function normalizePeriodo(p: any) {
  if (!p) return p;
  return {
    ...p,
    nome: p.nome || (p.ano ? `PAC ${p.ano}` : "Plano Anual 2027"),
    inicio: p.inicio ? String(p.inicio).split("T")[0] : "",
    fim: p.fim ? String(p.fim).split("T")[0] : "",
    ativo: p.ativo === true || p.ativo === "true" || p.ativo === 1,
  };
}

export function parseSafeNumber(val: any, fallback = 0): number {
  if (val === undefined || val === null || val === "") return fallback;
  if (typeof val === "number") return isNaN(val) ? fallback : val;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return fallback;
    // Recupera datas geradas erroneamente pelo Excel/Sheets a partir de números (ex: "3329-10-01T03:00:00.000Z" -> 3329.10)
    if (trimmed.includes("T") && (trimmed.includes("Z") || trimmed.includes("+"))) {
      const match = trimmed.match(/^(\d{1,6})-(\d{2})/);
      if (match) {
        const recovered = parseFloat(`${match[1]}.${match[2]}`);
        if (!isNaN(recovered)) return recovered;
      }
      return fallback;
    }
    // Remove R$ e espaços
    const clean = trimmed.replace(/[R$\s]/g, "");
    if (!clean) return fallback;
    // Formato brasileiro "1.234,56" ou "88,51"
    if (clean.includes(",")) {
      const normalized = clean.replace(/\./g, "").replace(",", ".");
      const num = parseFloat(normalized);
      return isNaN(num) ? fallback : num;
    }
    const num = parseFloat(clean);
    return isNaN(num) ? fallback : num;
  }
  const n = Number(val);
  return isNaN(n) ? fallback : n;
}

export function formatCurrency(value: any): string {
  const num = parseSafeNumber(value, 0);
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(num);
}

// Cache em memória do catálogo de materiais para hidratação defensiva instantânea
const memoryCatalogById = new Map<string, any>();
const memoryCatalogByCode = new Map<number, any>();
const memoryCatalogBySignature = new Map<string, any>();
let memoryCatalogList: any[] | null = null;
let memoryCatalogTimestamp = 0;

// Cache em memória de gerências para garantir sigla sempre resolvida (ex: 'GSAD', 'GESL', 'DG' em vez de UUID)
const memoryGerenciasById = new Map<string, string>();
let memoryGerenciasList: Record<string, unknown>[] | null = null;
let memoryGerenciasTimestamp = 0;

export function updateGerenciasCache(gerencias: any[], isFullList = false) {
  if (!Array.isArray(gerencias)) return;
  gerencias.forEach(g => {
    if (g && g.id && g.sigla) {
      memoryGerenciasById.set(String(g.id).trim().toLowerCase(), String(g.sigla).trim());
    }
  });
  if (isFullList && gerencias.length > 0) {
    memoryGerenciasList = gerencias;
    memoryGerenciasTimestamp = Date.now();
  }
}

export function updateCatalogCache(items: any[], isFullList = false) {
  if (!Array.isArray(items)) return;
  items.forEach(it => {
    if (it.id) memoryCatalogById.set(String(it.id).trim().toLowerCase(), it);
    const c = Number(it.codigo);
    if (!isNaN(c) && c > 0) memoryCatalogByCode.set(c, it);
    if (!isFullList && c > 0 && isMeaningfulMaterialText(it.descricao)) {
      const sig = buildCatalogSignature(it.categoria, it.unidade, it.valor_unitario);
      if (sig) {
        if (memoryCatalogBySignature.has(sig)) {
          const existing = memoryCatalogBySignature.get(sig);
          if (existing && existing.id !== it.id && Number(existing.codigo) !== c) {
            memoryCatalogBySignature.set(sig, null);
          }
        } else {
          memoryCatalogBySignature.set(sig, it);
        }
      }
    }
  });
  if (isFullList && items.length > 0) {
    memoryCatalogList = items;
    memoryCatalogTimestamp = Date.now();
    memoryCatalogBySignature.clear();
    buildCatalogUniqueSignatureMap(items).forEach((val, key) => {
      memoryCatalogBySignature.set(key, val);
    });
  } else {
    memoryCatalogList = null;
  }
}

export function removeFromCatalogCache(id?: string, codigo?: number) {
  if (id) memoryCatalogById.delete(String(id).trim().toLowerCase());
  if (codigo !== undefined && codigo !== null && !isNaN(Number(codigo))) {
    memoryCatalogByCode.delete(Number(codigo));
  }
  memoryCatalogBySignature.clear();
  memoryCatalogList = null;
}

function mapDbToPlanItem(s: any): PlanItem {
  if (!s) return s;
  const unitVal = parseSafeNumber(s.valor_unitario ?? s.item?.valor_unitario, 0);
  const qtdVal = parseSafeNumber(s.qtd_estimada ?? s.qtdEstimada, 0);

  const resolved = resolveSolicitacaoMaterial({
    solicitacao: s,
    catalogoById: memoryCatalogById,
    catalogoByCodigo: memoryCatalogByCode,
    catalogoBySignature: memoryCatalogBySignature,
  });
  const catItem = resolved.catItem;
  const code = resolved.codigo;
  const desc = resolved.descricao;
  const cat = resolved.categoria;
  const un = resolved.unidade;

  const resolvedGerencia = s.gerencias?.sigla 
    || (s.gerencia && !String(s.gerencia).includes("-") ? s.gerencia : undefined)
    || memoryGerenciasById.get(String(s.gerencia_id || s.gerencia || "").trim().toLowerCase()) 
    || s.gerencia 
    || "";

  const finalPrice = (catItem && catItem.valor_unitario !== undefined && Number(catItem.valor_unitario) > 0)
    ? Number(catItem.valor_unitario)
    : (unitVal > 0 ? unitVal : 0);

  return {
    id: s.id,
    item_id: s.item_id,
    codigo: code,
    descricao: desc,
    categoria: cat,
    unidade: un,
    valorUnitario: finalPrice,
    valor_unitario: finalPrice,
    qtdEstimada: qtdVal,
    qtd_estimada: qtdVal,
    prioridade: s.prioridade || s.grau_prioridade || "Baixa",
    observacao: s.observacao || "",
    status: s.status as SolicitacaoStatus,
    justificativaRejeicao: s.justificativa_rejeicao || "",
    justificativa_rejeicao: s.justificativa_rejeicao || "",
    gerencia: resolvedGerencia,
    gerencia_id: s.gerencia_id,
    diretoria_id: s.diretoria_id,
    diretoriaSigla: s.diretoriaSigla || s.diretorias?.sigla,
    periodo_id: s.periodo_id,
    tipo_origem: s.tipo_origem ?? null,
    diretoria_origem_id: s.diretoria_origem_id ?? null,
    diretoria_destino_id: s.diretoria_destino_id ?? null,
    created_at: s.created_at,
    updated_at: s.updated_at,
    item: {
      id: s.item_id || catItem?.id || s.item?.id || s.id,
      codigo: code,
      descricao: desc,
      categoria: cat,
      unidade: un,
      valor_unitario: unitVal > 0 ? unitVal : (catItem?.valor_unitario || 0),
    },
  } as unknown as PlanItem;
}
import type {
  PlanItem,
  SolicitacaoStatus,
  ServicoItem,
  Diretoria,
} from "@/types/plan.ts";
import type {
  RestricaoAtividade,
  ActivityPermissionContext,
  PermissionCheckResult,
  ModuloTipo,
  AtividadeTipo,
  StatusRestricao,
  EscopoTipo,
} from "@/types/restricoes.ts";
import type { AdminBudgetConfig, RoutingRule } from "./adminBudgetConfig.ts";
import type {
  PostgrestSingleResponse,
} from "@supabase/supabase-js";

const SUPABASE_PAGE_SIZE = 1000;

export async function registrarLogAtividade(
  acao: string,
  tabelaAfetada: string,
  registroId: string,
  detalhes?: any
) {
  try {
    let accessCode = "";
    if (typeof window !== "undefined") {
      const path = window.location.pathname;
      if (path.startsWith("/admin")) {
        accessCode = sessionStorage.getItem("access-code:admin") || "";
      } else if (path.includes("/gerencia/")) {
        accessCode = sessionStorage.getItem("access-code:gerencia") || "";
      } else if (path.startsWith("/diretoria")) {
        accessCode = sessionStorage.getItem("access-code:diretoria") || "";
      } else if (path.startsWith("/compras")) {
        accessCode = sessionStorage.getItem("access-code:compras") || "";
      } else {
        accessCode = 
          sessionStorage.getItem("access-code:admin") || 
          sessionStorage.getItem("access-code:diretoria") || 
          sessionStorage.getItem("access-code:gerencia") || 
          sessionStorage.getItem("access-code:compras") || 
          "";
      }
    }

    const matricula = (accessCode.startsWith("admin") || accessCode.startsWith("compras"))
      ? accessCode 
      : (accessCode.replace(/\D/g, "") || "desconhecido");

    if (gs.isGoogleSheetsActive()) {
      await gs.gsRegistrarLogAtividade(matricula, acao, tabelaAfetada, registroId, detalhes);
      return;
    }

    // Upsert to ensure FK constraint is satisfied without overwriting existing names
    await supabase.from("funcionarios").upsert([{
      matricula,
      nome: `Usuário ${matricula}`
    }], { onConflict: 'matricula', ignoreDuplicates: true });

    await supabase.from("logs_atividades").insert([{
      matricula,
      acao,
      tabela_afetada: tabelaAfetada,
      registro_id: registroId,
      detalhes: typeof detalhes === 'object' ? JSON.stringify(detalhes) : detalhes
    }]);
  } catch (error) {
    console.error("Falha ao registrar log de atividade:", error);
  }
}

export async function registrarLogAtividadeBulk(
  acao: string,
  tabelaAfetada: string,
  registrosIds: string[],
  detalhes?: any
) {
  if (registrosIds.length === 0) return;
  try {
    let accessCode = "";
    if (typeof window !== "undefined") {
      const path = window.location.pathname;
      if (path.startsWith("/admin")) {
        accessCode = sessionStorage.getItem("access-code:admin") || "";
      } else if (path.includes("/gerencia/")) {
        accessCode = sessionStorage.getItem("access-code:gerencia") || "";
      } else if (path.startsWith("/diretoria")) {
        accessCode = sessionStorage.getItem("access-code:diretoria") || "";
      } else if (path.startsWith("/compras")) {
        accessCode = sessionStorage.getItem("access-code:compras") || "";
      } else {
        accessCode = 
          sessionStorage.getItem("access-code:admin") || 
          sessionStorage.getItem("access-code:diretoria") || 
          sessionStorage.getItem("access-code:gerencia") || 
          sessionStorage.getItem("access-code:compras") || 
          "";
      }
    }
    const matricula = (accessCode.startsWith("admin") || accessCode.startsWith("compras"))
      ? accessCode 
      : (accessCode.replace(/\D/g, "") || "desconhecido");

    if (gs.isGoogleSheetsActive()) {
      try {
        if (registrosIds.length <= 3) {
          for (const id of registrosIds) {
            await gs.gsRegistrarLogAtividade(matricula, acao, tabelaAfetada, id, detalhes);
          }
        } else {
          await gs.gsRegistrarLogAtividade(matricula, acao, tabelaAfetada, `BULK (${registrosIds.length})`, {
            ...detalhes,
            totalItens: registrosIds.length,
            primeirosIds: registrosIds.slice(0, 10),
          });
        }
      } catch (logErr) {
        console.warn("Falha ao registrar log de atividade bulk no Google Sheets:", logErr);
      }
      return;
    }

    // Upsert to ensure FK constraint is satisfied without overwriting existing names
    await supabase.from("funcionarios").upsert([{
      matricula,
      nome: `Usuário ${matricula}`
    }], { onConflict: 'matricula', ignoreDuplicates: true });

    const payload = registrosIds.map(id => ({
      matricula,
      acao,
      tabela_afetada: tabelaAfetada,
      registro_id: id,
      detalhes: typeof detalhes === 'object' ? JSON.stringify(detalhes) : detalhes
    }));

    await supabase.from("logs_atividades").insert(payload);
  } catch (error) {
    console.error("Falha ao registrar logs de atividades em lote:", error);
  }
}
const DIRETORIAS_CACHE_KEY = "pac2027:diretorias";
const DIRETORIAS_CACHE_TTL_MS = 10 * 60 * 1000;

interface DiretoriaRow {
  id: string;
  sigla: string;
  nome?: string;
  descricao?: string;
  ativa?: boolean;
}

interface CacheData<T> {
  updatedAt: number;
  data: T[];
}

function loadDiretoriasCache(): DiretoriaRow[] | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = globalThis.localStorage.getItem(DIRETORIAS_CACHE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as CacheData<DiretoriaRow>;
    if (!parsed?.updatedAt || !Array.isArray(parsed.data)) return null;

    const isFresh = Date.now() - parsed.updatedAt <= DIRETORIAS_CACHE_TTL_MS;
    return isFresh ? normalizeDiretorias(parsed.data) : null;
  } catch {
    return null;
  }
}

function saveDiretoriasCache(data: DiretoriaRow[]): void {
  if (typeof window === "undefined") return;

  try {
    globalThis.localStorage.setItem(
      DIRETORIAS_CACHE_KEY,
      JSON.stringify({ updatedAt: Date.now(), data: normalizeDiretorias(data) })
    );
  } catch {
    // Ignora falhas de storage para não impactar o fluxo principal.
  }
}

function normalizeDiretorias(rows: DiretoriaRow[] | null | undefined): DiretoriaRow[] {
  const seen = new Set<string>();
  const unique: DiretoriaRow[] = [];
  for (const dir of rows || []) {
    const sigla = String(dir.sigla || "").trim().toUpperCase();
    const key = sigla || String(dir.id || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push({
      ...dir,
      sigla,
    });
  }
  return unique;
}

export function deduplicateGerencias<T extends Record<string, any>>(rows: T[] | null | undefined): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const g of rows || []) {
    const sigla = String(g.sigla || "").trim().toUpperCase();
    const dirId = String(g.diretoria_id || "").trim().toLowerCase();
    const key = (dirId && sigla) ? `${dirId}-${sigla}` : String(g.id || sigla).trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(g);
  }
  return unique;
}

export function deduplicatePeriodos<T extends Record<string, any>>(rows: T[] | null | undefined): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const p of rows || []) {
    const key = String(p.id || p.nome || "").trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(p);
  }
  return unique;
}

export function deduplicateById<T extends { id?: any }>(items: T[] | null | undefined): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const it of items || []) {
    const id = String(it?.id || "").trim().toLowerCase();
    if (id) {
      if (seen.has(id)) continue;
      seen.add(id);
    }
    unique.push(it);
  }
  return unique;
}

export function deduplicateItensCatalogo<T extends Record<string, any>>(items: T[] | null | undefined): T[] {
  const seen = new Set<number>();
  const unique: T[] = [];
  for (const it of items || []) {
    const cod = Number(it?.codigo);
    if (!isNaN(cod) && cod > 0) {
      if (seen.has(cod)) continue;
      seen.add(cod);
    }
    unique.push(it);
  }
  return unique;
}

async function fetchAllPages<T>(
  queryFactory: (
    from: number,
    to: number,
    includeCount: boolean
  ) => Promise<PostgrestSingleResponse<T[]>>
): Promise<T[]> {
  const CHUNK_SIZE = 5;
  const allRows: T[] = [];
  let currentFrom = 0;
  let hasMore = true;

  while (hasMore) {
    const promises = [];
    for (let i = 0; i < CHUNK_SIZE; i++) {
      const start = currentFrom + i * SUPABASE_PAGE_SIZE;
      const end = start + SUPABASE_PAGE_SIZE - 1;
      promises.push(queryFactory(start, end, false).then(res => {
        if (res.error) throw res.error;
        return res.data || [];
      }));
    }
    
    const results = await Promise.all(promises);
    
    for (const rows of results) {
      allRows.push(...rows);
      if (rows.length < SUPABASE_PAGE_SIZE) {
        hasMore = false;
        break;
      }
    }
    
    // SAFETY LIMIT removido a pedido do usuário para carregar todos os itens
    // if (allRows.length >= 50000) {
    //   hasMore = false;
    //   break;
    // }
    
    if (hasMore) {
      currentFrom += CHUNK_SIZE * SUPABASE_PAGE_SIZE;
    }
  }

  return allRows;
}

// ============ DIRETORIAS & GERÊNCIAS ============

export async function getDiretorias(): Promise<DiretoriaRow[]> {
  const cached = loadDiretoriasCache();
  if (cached && cached.length > 0) {
    return cached;
  }

  if (gs.isGoogleSheetsActive()) {
    try {
      const data = await gs.gsGetDiretorias();
      if (data && data.length > 0) {
        const normalized = normalizeDiretorias(data as DiretoriaRow[]);
        const filtered = normalized.filter((dir) => dir.ativa !== false);
        saveDiretoriasCache(filtered);
        return filtered;
      }
    } catch (e) {
      console.warn("Erro ao buscar diretorias no Google Sheets:", e);
    }
  }

  const query = await supabase
    .from("diretorias")
    .select("*")
    .order("sigla");

  if (!query.error) {
    const normalized = normalizeDiretorias(query.data as DiretoriaRow[]);
    const hasAtivaFlag = normalized.some((dir) =>
      Object.prototype.hasOwnProperty.call(dir, "ativa")
    );
    const filtered = hasAtivaFlag
      ? normalized.filter((dir) => dir.ativa !== false)
      : normalized;

    saveDiretoriasCache(filtered);
    return filtered;
  }

  if (cached && cached.length > 0) {
    return cached;
  }

  throw query.error;
}

export async function getGerenciasByDiretoria(
  diretoriaId: string
): Promise<Record<string, unknown>[]> {
  if (memoryGerenciasList && memoryGerenciasList.length > 0 && Date.now() - memoryGerenciasTimestamp < 120000) {
    const matched = memoryGerenciasList.filter(
      (g: any) => String(g.diretoria_id) === String(diretoriaId) && g.ativa !== false && g.ativa !== "false"
    );
    if (matched.length > 0) return matched;
  }

  if (gs.isGoogleSheetsActive()) {
    const data = await gs.gsGetGerencias(diretoriaId);
    const filtered = (data || []).filter((g: any) => g.ativa !== false && g.ativa !== "false");
    const deduplicated = deduplicateGerencias(filtered);
    updateGerenciasCache(deduplicated);
    return deduplicated;
  }

  const { data, error } = await supabase
    .from("gerencias")
    .select("*")
    .eq("diretoria_id", diretoriaId)
    .eq("ativa", true)
    .order("sigla");

  if (error) throw error;
  const deduplicated = deduplicateGerencias(data || []);
  updateGerenciasCache(deduplicated);
  return deduplicated;
}

export async function getAllGerencias(): Promise<Record<string, unknown>[]> {
  if (memoryGerenciasList && memoryGerenciasList.length > 0 && Date.now() - memoryGerenciasTimestamp < 120000) {
    return memoryGerenciasList;
  }

  if (gs.isGoogleSheetsActive()) {
    const data = await gs.gsGetGerencias();
    const filtered = (data || []).filter((g: any) => g.ativa !== false && g.ativa !== "false");
    const deduplicated = deduplicateGerencias(filtered);
    updateGerenciasCache(deduplicated, true);
    return deduplicated;
  }

  const { data, error } = await supabase
    .from("gerencias")
    .select("*")
    .order("sigla");

  if (error) throw error;
  const deduplicated = deduplicateGerencias(data || []);
  updateGerenciasCache(deduplicated, true);
  return deduplicated;
}

export async function getTodasGerencias(): Promise<Record<string, unknown>[]> {
  if (memoryGerenciasList && memoryGerenciasList.length > 0 && Date.now() - memoryGerenciasTimestamp < 120000) {
    return memoryGerenciasList;
  }

  if (gs.isGoogleSheetsActive()) {
    const data = await gs.gsGetGerencias();
    const filtered = (data || []).filter((g: any) => g.ativa !== false && g.ativa !== "false");
    const deduplicated = deduplicateGerencias(filtered);
    updateGerenciasCache(deduplicated, true);
    return deduplicated;
  }

  const { data, error } = await supabase
    .from("gerencias")
    .select("*")
    .order("sigla");

  if (error) throw error;
  const deduplicated = deduplicateGerencias(data || []);
  updateGerenciasCache(deduplicated, true);
  return deduplicated;
}

export async function getDiretoriasComDetalhes(): Promise<
  (Diretoria & { totalGerencias: number; totalItens: number })[]
> {
  if (gs.isGoogleSheetsActive()) {
    const [diretorias, gerencias, solicitacoesCounts, servicos] = await Promise.all([
      gs.gsGetDiretorias(),
      gs.gsGetGerencias(),
      gs.gsGetSolicitacoesCountByDiretoria().catch(() => ({} as Record<string, number>)),
      gs.gsGetServicos()
    ]);
    const uniqueDirs = normalizeDiretorias(diretorias as any);
    const uniqueGers = deduplicateGerencias(gerencias as any);
    return uniqueDirs.map((dir: any) => {
      const gCount = uniqueGers.filter((g: any) => String(g.diretoria_id) === String(dir.id) && g.ativa !== false).length;
      const sCount = Number((solicitacoesCounts as Record<string, number>)?.[dir.id] || 0);
      const servCount = (servicos || []).filter((s: any) => String(s.diretoria_id) === String(dir.id)).length;
      return {
        id: dir.id,
        sigla: dir.sigla,
        nome: dir.nome,
        totalGerencias: gCount,
        totalItens: sCount + servCount,
      } as Diretoria & { totalGerencias: number; totalItens: number };
    });
  }

  const { data: diretorias, error: errDir } = await supabase
    .from("diretorias")
    .select("*")
    .eq("ativa", true)
    .order("sigla");

  if (errDir) throw errDir;
  const uniqueDirs = normalizeDiretorias(diretorias as any);

  const diretoriasComDetalhes = await Promise.all(
    uniqueDirs.map(async (dir: unknown) => {
      const dirTyped = dir as Diretoria & { id: string };
      
      const { data: gerencias } = await supabase
        .from("gerencias")
        .select("*")
        .eq("diretoria_id", dirTyped.id)
        .eq("ativa", true);

      const { count: totalItens, error: errSolicitacoes } = await supabase
        .from("solicitacoes")
        .select("id", { count: "exact", head: true })
        .eq("diretoria_id", dirTyped.id)
        .gt("qtd_estimada", 0);

      if (errSolicitacoes) throw errSolicitacoes;

      return {
        ...dirTyped,
        totalGerencias: deduplicateGerencias(gerencias || []).length,
        totalItens: totalItens || 0,
      };
    })
  );

  return diretoriasComDetalhes;
}

// ============ PERÍODOS ============

export async function getPeriodosAtivos(): Promise<Record<string, unknown>[]> {
  if (gs.isGoogleSheetsActive()) {
    const list = await gs.gsGetPeriodos();
    const periodos = (list || []).map(normalizePeriodo).filter((p: any) => p.ativo);
    return deduplicatePeriodos(periodos);
  }

  const { data, error } = await supabase
    .from("periodos")
    .select("*")
    .eq("ativo", true)
    .order("fim", { ascending: false });

  if (error) throw error;
  return deduplicatePeriodos(data || []);
}

export async function getTodosPeriodos(): Promise<Record<string, unknown>[]> {
  if (gs.isGoogleSheetsActive()) {
    const list = await gs.gsGetPeriodos();
    const periodos = (list || []).map(normalizePeriodo);
    return deduplicatePeriodos(periodos);
  }

  const { data, error } = await supabase
    .from("periodos")
    .select("*")
    .order("created_at", { ascending: true });

  if (error) throw error;
  return deduplicatePeriodos(data || []);
}

export async function createPeriodo(periodo: {
  nome: string;
  inicio: string;
  fim: string;
}): Promise<Record<string, unknown>> {
  if (gs.isGoogleSheetsActive()) {
    const saved = await gs.gsCreatePeriodo({ ...periodo, ativo: false });
    await registrarLogAtividade("CRIAR", "periodos", saved.id || "novo", { periodo });
    return saved || {};
  }

  const { data, error } = await supabase
    .from("periodos")
    .insert([{ ...periodo, ativo: false }])
    .select();

  if (error) throw error;

  if (data && data[0]) {
    await registrarLogAtividade("CRIAR", "periodos", data[0].id, { periodo: periodo });
  }

  return data?.[0] || {};
}

export async function updatePeriodo(
  periodoId: string,
  updates: {
    nome?: string;
    inicio?: string;
    fim?: string;
    ativo?: boolean;
  }
): Promise<Record<string, unknown>> {
  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdatePeriodo(periodoId, updates);
    await registrarLogAtividade("EDITAR", "periodos", periodoId, { updates });
    return updated || {};
  }

  const { data, error } = await supabase
    .from("periodos")
    .update(updates)
    .eq("id", periodoId)
    .select("*");

  if (error) {
    throw error;
  }

  if (!data || data.length === 0) {
    const msg =
      "Atualizacao bloqueada. Verifique RLS/policies na tabela periodos.";
    throw new Error(msg);
  }

  await registrarLogAtividade("EDITAR", "periodos", periodoId, { updates });

  return data[0];
}

export async function cleanupDuplicatePeriodos(): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    return true;
  }

  const { data: allPeriodos, error: fetchError } = await supabase
    .from("periodos")
    .select("*")
    .order("created_at", { ascending: true });

  if (fetchError) throw fetchError;
  if (!allPeriodos || allPeriodos.length <= 1) return true;

  const todosExcetoPrimeiro = allPeriodos.slice(1);

  for (const periodo of todosExcetoPrimeiro) {
    const periodoTyped = periodo as { id: string };
    const { error } = await supabase
      .from("periodos")
      .delete()
      .eq("id", periodoTyped.id);
    if (error) throw error;
  }

  const periodoFirst = allPeriodos[0] as { id: string };
  const { error: activateError } = await supabase
    .from("periodos")
    .update({ ativo: true })
    .eq("id", periodoFirst.id);

  if (activateError) throw activateError;
  return true;
}

// ============ SOLICITAÇÕES ============

export async function getSolicitacoesByGerencia(
  gerenciaId: string,
  periodoId: string
): Promise<PlanItem[]> {
  if (memoryCatalogById.size === 0) {
    await getItensCatalogo().catch(() => []);
  }

  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetSolicitacoes({ gerencia_id: gerenciaId, periodo_id: periodoId });
    return deduplicateById((rows || []).map(mapDbToPlanItem));
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("solicitacoes")
      .select("*, item:itens_catalogo!solicitacoes_item_id_fkey(codigo, descricao, categoria, unidade, valor_unitario)")
      .eq("gerencia_id", gerenciaId)
      .eq("periodo_id", periodoId)
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<any[]>>
  );

  return deduplicateById(data.map((s: any) => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: s,
      catalogoById: memoryCatalogById,
      catalogoByCodigo: memoryCatalogByCode,
      defaultCategoria: "diversos",
    });
    return {
      id: s.id,
      item_id: s.item_id,
      codigo: resolved.codigo,
      descricao: resolved.descricao,
      categoria: resolved.categoria,
      unidade: resolved.unidade,
      valorUnitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      valor_unitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      qtdEstimada: s.qtd_estimada ?? 0,
      qtd_estimada: s.qtd_estimada ?? 0,
      prioridade: s.prioridade || "Baixa",
      observacao: s.observacao || "",
      status: s.status as SolicitacaoStatus,
      justificativaRejeicao: s.justificativa_rejeicao || "",
      justificativa_rejeicao: s.justificativa_rejeicao || "",
      gerencia: s.gerencias?.sigla || "",
      gerencia_id: s.gerencia_id,
      diretoria_id: s.diretoria_id,
      periodo_id: s.periodo_id,
      tipo_origem: s.tipo_origem ?? null,
      diretoria_origem_id: s.diretoria_origem_id ?? null,
      diretoria_destino_id: s.diretoria_destino_id ?? null,
      created_at: s.created_at,
      updated_at: s.updated_at,
    } as unknown as PlanItem;
  }));
}

export async function deleteSolicitacao(itemId: string | number): Promise<boolean> {
  if (!itemId) throw new Error("ID inválido para exclusão");

  await assertActivityAllowed({
    modulo: "aquisicao",
    atividade: "excluir_item",
  });

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteSolicitacao(String(itemId));
    await registrarLogAtividade("EXCLUIR", "solicitacoes", String(itemId));
    return true;
  }

  const idStr = String(itemId);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr);

  let targetId = idStr;
  if (!isUuid) {
    const { data } = await supabase
      .from("solicitacoes")
      .select("id")
      .eq("codigo", Number(itemId))
      .maybeSingle();
    if (data?.id) {
      targetId = data.id;
    }
  }

  await supabase.from("solicitacao_historico").delete().eq("solicitacao_id", targetId);
  await supabase.from("aprovacao").delete().eq("referencia_id", targetId);
  await supabase.from("log_orcamentario").delete().eq("referencia_id", targetId);

  let { error } = await supabase
    .from("solicitacoes")
    .delete()
    .eq("id", targetId);

  if (error && !isUuid) {
    const res = await supabase.from("solicitacoes").delete().eq("codigo", Number(itemId));
    error = res.error;
  }

  if (error) {
    console.error("Erro ao deletar solicitacao:", error);
    throw error;
  }
  
  await registrarLogAtividade("EXCLUIR", "solicitacoes", targetId);
  
  return true;
}

export async function deleteSolicitacoesBulk(itemIds: (string | number)[]): Promise<boolean> {
  if (!itemIds || itemIds.length === 0) return false;

  await assertActivityAllowed({
    modulo: "aquisicao",
    atividade: "excluir_item",
  });

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteSolicitacoesBulk(itemIds.map(String));
    await registrarLogAtividade("EXCLUIR", "solicitacoes", "BULK", { ids: itemIds });
    return true;
  }

  const stringIds = itemIds.map(String);
  const uuidIds = stringIds.filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  const numericItems = itemIds.filter(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))).map(Number);

  if (numericItems.length > 0) {
    const { data } = await supabase
      .from("solicitacoes")
      .select("id")
      .in("codigo", numericItems);
    if (data) {
      data.forEach((r: any) => {
        if (r?.id && !uuidIds.includes(r.id)) {
          uuidIds.push(r.id);
        }
      });
    }
  }

  if (uuidIds.length > 0) {
    await supabase.from("solicitacao_historico").delete().in("solicitacao_id", uuidIds);
    await supabase.from("aprovacao").delete().in("referencia_id", uuidIds);
    await supabase.from("log_orcamentario").delete().in("referencia_id", uuidIds);

    const { error } = await supabase
      .from("solicitacoes")
      .delete()
      .in("id", uuidIds);

    if (error) {
      console.error("Erro ao deletar solicitacoes em massa:", error);
      throw error;
    }
  }

  if (numericItems.length > 0) {
    await supabase.from("solicitacoes").delete().in("codigo", numericItems);
  }
  
  await registrarLogAtividade("EXCLUIR", "solicitacoes", "BULK", { ids: itemIds });
  
  return true;
}

export async function getSolicitacoesByDiretoria(
  diretoriaId: string,
  periodoId: string
): Promise<PlanItem[]> {
  if (memoryCatalogById.size === 0) {
    await getItensCatalogo().catch(() => []);
  }

  if (gs.isGoogleSheetsActive()) {
    const [, rows] = await Promise.all([
      memoryGerenciasById.size === 0 ? getTodasGerencias().catch(() => []) : Promise.resolve([]),
      gs.gsGetSolicitacoes({ diretoria_id: diretoriaId, periodo_id: periodoId }),
    ]);
    return deduplicateById((rows || []).map(mapDbToPlanItem));
  }

  const todasGerencias = await getTodasGerencias().catch(() => []);
  const gerenciasDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(diretoriaId));
  const gerenciaIds = Array.from(new Set(gerenciasDaDir.map((g: any) => String(g.id)).filter(Boolean)));

  const data = await fetchAllPages<any>((from, to) => {
    let q = supabase
      .from("solicitacoes")
      .select("*, item:itens_catalogo!solicitacoes_item_id_fkey(codigo, descricao, categoria, unidade, valor_unitario), gerencias!fk_solicitacoes_gerencia(sigla, nome), diretorias!fk_solicitacoes_diretoria(sigla, nome)")
      .eq("periodo_id", periodoId);

    if (gerenciaIds.length > 0) {
      q = q.or(`diretoria_id.eq.${diretoriaId},gerencia_id.in.(${gerenciaIds.join(",")})`);
    } else {
      q = q.eq("diretoria_id", diretoriaId);
    }

    return q
      .in("status", [
        "rascunho",
        "enviado",
        "em_analise",
        "aprovado",
        "rejeitado",
        "em_compra",
        "concluido",
      ])
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<PlanItem[]>>;
  });

  return deduplicateById(data.map((s: any) => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: s,
      catalogoById: memoryCatalogById,
      catalogoByCodigo: memoryCatalogByCode,
      defaultCategoria: "diversos",
    });
    return {
      id: s.id,
      item_id: s.item_id,
      codigo: resolved.codigo,
      descricao: resolved.descricao,
      categoria: resolved.categoria,
      unidade: resolved.unidade,
      valorUnitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      valor_unitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      qtdEstimada: s.qtd_estimada ?? 0,
      qtd_estimada: s.qtd_estimada ?? 0,
      prioridade: s.prioridade || "Média",
      observacao: s.observacao || "",
      status: s.status as SolicitacaoStatus,
      justificativaRejeicao: s.justificativa_rejeicao || "",
      justificativa_rejeicao: s.justificativa_rejeicao || "",
      gerencia: s.gerencias?.sigla || "N/A",
      gerencia_id: s.gerencia_id,
      diretoria_id: s.diretoria_id,
      diretoriaSigla: s.diretorias?.sigla,
      periodo_id: s.periodo_id,
      tipo_origem: s.tipo_origem ?? null,
      diretoria_origem_id: s.diretoria_origem_id ?? null,
      diretoria_destino_id: s.diretoria_destino_id ?? null,
      created_at: s.created_at,
      updated_at: s.updated_at,
    } as PlanItem;
  }));
}

export async function getSolicitacoesByPeriodo({
  periodoId,
}: {
  periodoId: string;
}): Promise<PlanItem[]> {
  if (memoryCatalogById.size === 0) {
    await getItensCatalogo().catch(() => []);
  }

  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetSolicitacoes({ periodo_id: periodoId });
    return deduplicateById((rows || []).map(mapDbToPlanItem));
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("solicitacoes")
      .select("*, item:itens_catalogo!solicitacoes_item_id_fkey(codigo, descricao, categoria, unidade, valor_unitario), gerencias!fk_solicitacoes_gerencia(sigla, nome), diretorias!fk_solicitacoes_diretoria(sigla, nome)")
      .eq("periodo_id", periodoId)
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<PlanItem[]>>
  );

  return data.map((s: any) => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: s,
      catalogoById: memoryCatalogById,
      catalogoByCodigo: memoryCatalogByCode,
      defaultCategoria: "diversos",
    });
    return {
      id: s.id,
      item_id: s.item_id,
      codigo: resolved.codigo,
      descricao: resolved.descricao,
      categoria: resolved.categoria,
      unidade: resolved.unidade,
      valorUnitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      valor_unitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      qtdEstimada: s.qtd_estimada ?? 0,
      qtd_estimada: s.qtd_estimada ?? 0,
      prioridade: s.prioridade || "Média",
      observacao: s.observacao || "",
      status: s.status as SolicitacaoStatus,
      justificativaRejeicao: s.justificativa_rejeicao || "",
      justificativa_rejeicao: s.justificativa_rejeicao || "",
      gerencia: s.gerencias?.sigla || "N/A",
      gerencia_id: s.gerencia_id,
      diretoria_id: s.diretoria_id,
      diretoriaSigla: s.diretorias?.sigla,
      periodo_id: s.periodo_id,
      tipo_origem: s.tipo_origem ?? null,
      diretoria_origem_id: s.diretoria_origem_id ?? null,
      diretoria_destino_id: s.diretoria_destino_id ?? null,
      created_at: s.created_at,
      updated_at: s.updated_at,
    } as PlanItem;
  });
}

export async function getServicosByPeriodo({
  periodoId,
}: {
  periodoId: string;
}): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetServicos({ periodo_id: periodoId });
    return (rows || []).map(mapDbToServicoItem);
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("servicos")
      .select("*")
      .eq("periodo_id", periodoId)
      .order("item")
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<any[]>>
  );

  return data;
}

export async function getSolicitacoesResumoByPeriodo({
  periodoId,
}: {
  periodoId: string;
}): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    return (await gs.gsGetSolicitacoes({ periodo_id: periodoId })) || [];
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("solicitacoes")
      .select("id, status, gerencia_id, diretoria_id, valor_unitario, qtd_estimada, categoria, created_at")
      .eq("periodo_id", periodoId)
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<any[]>>
  );

  return data;
}

export async function getServicosResumoByPeriodo({
  periodoId,
}: {
  periodoId: string;
}): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    return (await gs.gsGetServicos({ periodo_id: periodoId })) || [];
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("servicos")
      .select("id, status, gerencia_id, diretoria_id, tipo_contratacao, estimativa_valor, categoria, created_at")
      .eq("periodo_id", periodoId)
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<any[]>>
  );

  return data;
}


export async function getSolicitacoesCompras(
  periodoId: string
): Promise<unknown[]> {
  if (memoryCatalogById.size === 0) {
    await getItensCatalogo().catch(() => []);
  }

  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetSolicitacoes({
      periodo_id: periodoId,
      status: "aprovado,em_compra,concluido",
    });
    return (rows || []).map(mapDbToPlanItem);
  }

  const data = await fetchAllPages<any>((from, to) =>
    supabase
      .from("solicitacoes")
      .select("*, item:itens_catalogo!solicitacoes_item_id_fkey(codigo, descricao, categoria, unidade, valor_unitario), diretorias!fk_solicitacoes_diretoria(sigla), gerencias!fk_solicitacoes_gerencia(sigla)")
      .eq("periodo_id", periodoId)
      .in("status", ["aprovado", "em_compra", "concluido"])
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<unknown[]>>
  );

  return data.map((s: any) => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: s,
      catalogoById: memoryCatalogById,
      catalogoByCodigo: memoryCatalogByCode,
      defaultCategoria: "diversos",
    });
    return {
      id: s.id,
      item_id: s.item_id,
      codigo: resolved.codigo,
      descricao: resolved.descricao,
      categoria: resolved.categoria,
      unidade: resolved.unidade,
      valor_unitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      valorUnitario: s.valor_unitario ?? resolved.catItem?.valor_unitario ?? s.item?.valor_unitario ?? 0,
      qtd_estimada: s.qtd_estimada ?? 0,
      qtdEstimada: s.qtd_estimada ?? 0,
      prioridade: s.prioridade || "Média",
      observacao: s.observacao || "",
      status: s.status as SolicitacaoStatus,
      justificativa_rejeicao: s.justificativa_rejeicao || "",
      justificativaRejeicao: s.justificativa_rejeicao || "",
      gerencia_id: s.gerencia_id,
      diretoria_id: s.diretoria_id,
      periodo_id: s.periodo_id,
      gerencias: s.gerencias,
      diretorias: s.diretorias,
      created_at: s.created_at,
      updated_at: s.updated_at,
    };
  });
}

export async function getServicosCompras(periodoId: string): Promise<unknown[]> {
  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetServicos({
      periodo_id: periodoId,
      status: "aprovado,em_compra,concluido",
    });
    return (rows || []).map(mapDbToServicoItem);
  }

  return await fetchAllPages<unknown>((from, to) =>
    supabase
      .from("servicos")
      .select("*, diretorias!fk_servicos_diretoria(sigla), gerencias!fk_servicos_gerencia(sigla)")
      .eq("periodo_id", periodoId)
      .in("status", ["aprovado", "em_compra", "concluido"])
      .order("item")
      .order("id")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<unknown[]>>
  );
}

function isMissingOriginColumnError(error: any): boolean {
  const msg = String(error?.message || error?.details || error?.hint || "").toLowerCase();
  return (
    msg.includes("tipo_origem") ||
    msg.includes("diretoria_origem_id") ||
    msg.includes("diretoria_destino_id")
  );
}

function stripOriginColumns<T extends Record<string, any>>(obj: T): Omit<T, "tipo_origem" | "diretoria_origem_id" | "diretoria_destino_id"> {
  const { tipo_origem: _t, diretoria_origem_id: _o, diretoria_destino_id: _d, ...rest } = obj;
  return rest;
}

export async function createSolicitacao(solicitacao: Partial<PlanItem> & {
  periodo_id: string;
  diretoria_id: string;
  gerencia_id: string;
  item_id?: string;
}): Promise<PlanItem> {
  await assertActivityAllowed({
    periodoId: solicitacao.periodo_id,
    gerenciaId: solicitacao.gerencia_id,
    diretoriaId: solicitacao.diretoria_id,
    modulo: "aquisicao",
    atividade: "adicionar_item",
  });

  let itemId = solicitacao.item_id;
  if (!itemId && solicitacao.codigo) {
    const cachedItem = memoryCatalogByCode.get(Number(solicitacao.codigo));
    if (cachedItem?.id) {
      itemId = String(cachedItem.id);
    } else {
      const { data: itemRows } = await supabase
        .from("itens_catalogo")
        .select("id, valor_unitario")
        .eq("codigo", solicitacao.codigo)
        .limit(1);
      if (itemRows && itemRows.length > 0 && itemRows[0]?.id) {
        itemId = itemRows[0].id;
      }
    }
  }

  const payload: Record<string, unknown> = {
    periodo_id: solicitacao.periodo_id,
    diretoria_id: solicitacao.diretoria_id,
    gerencia_id: solicitacao.gerencia_id,
    item_id: itemId,
    valor_unitario:
      solicitacao.valorUnitario ??
      (solicitacao as unknown as { valor_unitario: number }).valor_unitario ?? 0,
    qtd_estimada:
      solicitacao.qtdEstimada ??
      (solicitacao as unknown as { qtd_estimada: number }).qtd_estimada ?? 0,
    prioridade: solicitacao.prioridade || "Baixa",
    observacao: solicitacao.observacao || null,
    status: solicitacao.status || "rascunho",
    tipo_origem: solicitacao.tipo_origem || "NATIVO",
    diretoria_origem_id: solicitacao.diretoria_origem_id ?? null,
    diretoria_destino_id: solicitacao.diretoria_destino_id ?? null,
  };

  const resolvedCreate = resolveSolicitacaoMaterial({
    solicitacao: { ...solicitacao, item_id: itemId },
    catalogoById: memoryCatalogById,
    catalogoByCodigo: memoryCatalogByCode,
    catalogoBySignature: memoryCatalogBySignature,
  });
  if (!itemId && resolvedCreate.catItem?.id) {
    itemId = String(resolvedCreate.catItem.id);
  }
  if (!itemId && !hasValidMaterialIdentification(resolvedCreate)) {
    throw new Error("Não é possível criar solicitação sem código e descrição identificados.");
  }

  if (gs.isGoogleSheetsActive()) {
    const created = await gs.gsCreateSolicitacao({
      ...payload,
      codigo: resolvedCreate.codigo > 0 ? resolvedCreate.codigo : solicitacao.codigo,
      descricao: isMeaningfulMaterialText(resolvedCreate.descricao) ? resolvedCreate.descricao : solicitacao.descricao,
      categoria: isMeaningfulMaterialText(resolvedCreate.categoria) ? resolvedCreate.categoria : solicitacao.categoria,
      unidade: resolvedCreate.unidade || solicitacao.unidade,
    });
    await registrarLogAtividade("CRIAR", "solicitacoes", created.id, {
      ...payload,
      item_codigo: solicitacao.codigo,
      descricao: solicitacao.descricao,
      categoria: solicitacao.categoria,
    });
    return mapDbToPlanItem(created);
  }

  let { data, error } = await supabase
    .from("solicitacoes")
    .insert([payload])
    .select()
    .single();

  if (error && isMissingOriginColumnError(error)) {
    const retry = await supabase
      .from("solicitacoes")
      .insert([stripOriginColumns(payload)])
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;
  
  await registrarLogAtividade("CRIAR", "solicitacoes", data.id, {
    ...payload,
    item_codigo: solicitacao.codigo,
    descricao: solicitacao.descricao,
    categoria: solicitacao.categoria,
  });

  return {
    id: data.id,
    item_id: data.item_id,
    codigo: solicitacao.codigo ? Number(solicitacao.codigo) : 0,
    descricao: solicitacao.descricao || "",
    categoria: solicitacao.categoria || "diversos",
    unidade: solicitacao.unidade || "un",
    valorUnitario: data.valor_unitario ?? (solicitacao.valorUnitario || 0),
    qtdEstimada: data.qtd_estimada,
    prioridade: data.prioridade,
    observacao: data.observacao,
    status: data.status,
    gerencia: "",
    gerencia_id: data.gerencia_id,
    diretoria_id: data.diretoria_id,
    periodo_id: data.periodo_id,
  } as unknown as PlanItem;
}

export async function updateSolicitacao(
  id: string,
  updates: Partial<PlanItem> | any
): Promise<PlanItem> {
  const dbUpdates: Record<string, unknown> = {};

  if (updates.qtdEstimada !== undefined) dbUpdates.qtd_estimada = updates.qtdEstimada;
  if (updates.qtd_estimada !== undefined) dbUpdates.qtd_estimada = updates.qtd_estimada;
  if (updates.observacao !== undefined) dbUpdates.observacao = updates.observacao;
  if (updates.prioridade !== undefined) dbUpdates.prioridade = updates.prioridade;
  if (updates.valorUnitario !== undefined) dbUpdates.valor_unitario = updates.valorUnitario;
  if (updates.valor_unitario !== undefined) dbUpdates.valor_unitario = updates.valor_unitario;
  if (updates.status !== undefined) dbUpdates.status = updates.status;
  if (updates.justificativa_rejeicao !== undefined) dbUpdates.justificativa_rejeicao = updates.justificativa_rejeicao;
  if (updates.justificativaRejeicao !== undefined) dbUpdates.justificativa_rejeicao = updates.justificativaRejeicao;
  if (updates.item_id !== undefined) dbUpdates.item_id = updates.item_id;
  if (updates.tipo_origem !== undefined) dbUpdates.tipo_origem = updates.tipo_origem;
  if (updates.diretoria_origem_id !== undefined) dbUpdates.diretoria_origem_id = updates.diretoria_origem_id;
  if (updates.diretoria_destino_id !== undefined) dbUpdates.diretoria_destino_id = updates.diretoria_destino_id;

  if (Object.keys(dbUpdates).length === 0 && updates.descricao === undefined && updates.unidade === undefined) {
    return {} as PlanItem;
  }

  // Validação de restrição para campos específicos se informados
  if (dbUpdates.qtd_estimada !== undefined) {
    await assertActivityAllowed({ modulo: "aquisicao", atividade: "alterar_quantidade" });
  }
  if (dbUpdates.prioridade !== undefined) {
    await assertActivityAllowed({ modulo: "aquisicao", atividade: "alterar_prioridade" });
  }
  if (dbUpdates.observacao !== undefined) {
    await assertActivityAllowed({ modulo: "aquisicao", atividade: "adicionar_observacao" });
  }

  dbUpdates.updated_at = new Date().toISOString();

  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdateSolicitacao(id, dbUpdates);
    await registrarLogAtividade("EDITAR", "solicitacoes", id, dbUpdates);
    return mapDbToPlanItem(updated);
  }

  let { data, error } = await supabase
    .from("solicitacoes")
    .update(dbUpdates)
    .eq("id", id)
    .select()
    .single();

  if (error && isMissingOriginColumnError(error)) {
    const retry = await supabase
      .from("solicitacoes")
      .update(stripOriginColumns(dbUpdates))
      .eq("id", id)
      .select()
      .single();
    data = retry.data;
    error = retry.error;
  }

  if (error) throw error;

  if (updates.descricao !== undefined || updates.unidade !== undefined) {
    try {
      const catUpdates: Record<string, unknown> = {};
      if (updates.descricao !== undefined) catUpdates.descricao = updates.descricao;
      if (updates.unidade !== undefined) catUpdates.unidade = updates.unidade;

      if (data.item_id) {
        await supabase.from("itens_catalogo").update(catUpdates).eq("id", data.item_id);
      } else if (updates.codigo) {
        await supabase.from("itens_catalogo").update(catUpdates).eq("codigo", updates.codigo);
      }
    } catch (e) {
      console.warn("Não foi possível atualizar itens_catalogo:", e);
    }
  }
  
  await registrarLogAtividade("EDITAR", "solicitacoes", id, dbUpdates);
  
  return {
    id: data.id,
    item_id: data.item_id,
    codigo: updates.codigo ? Number(updates.codigo) : 0,
    descricao: updates.descricao || "",
    categoria: updates.categoria || "diversos",
    unidade: updates.unidade || "un",
    valorUnitario: data.valor_unitario ?? 0,
    qtdEstimada: data.qtd_estimada,
    prioridade: data.prioridade,
    observacao: data.observacao,
    status: data.status,
    justificativaRejeicao: data.justificativa_rejeicao,
    gerencia: "",
    gerencia_id: data.gerencia_id,
    diretoria_id: data.diretoria_id,
    periodo_id: data.periodo_id,
  } as unknown as PlanItem;
}

export async function updateSolicitacaoStatus(
  id: string,
  status: SolicitacaoStatus,
  justificativa?: string
): Promise<PlanItem> {
  let atividade: AtividadeTipo = "editar_item";
  if (status === "enviado") atividade = "enviar_solicitacao";
  else if (status === "aprovado") atividade = "aprovar";
  else if (status === "rejeitado") atividade = "reprovar";
  else if (status === "rascunho") atividade = "devolver_solicitacao";
  else if (status === "em_compra") atividade = "enviar_compras";

  const { data: solData } = await supabase
    .from("solicitacoes")
    .select("periodo_id, gerencia_id, diretoria_id")
    .eq("id", id)
    .maybeSingle();

  if (solData) {
    await assertActivityAllowed({
      periodoId: solData.periodo_id,
      gerenciaId: solData.gerencia_id,
      diretoriaId: solData.diretoria_id,
      modulo: "aquisicao",
      atividade,
    });
  }

  const updates: Record<string, unknown> = { status };

  if (status === "enviado") {
    updates.enviado_em = new Date().toISOString();
  } else if (status === "aprovado") {
    updates.aprovado_em = new Date().toISOString();
  } else if (status === "rejeitado" && justificativa) {
    updates.justificativa_rejeicao = justificativa;
  }

  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdateSolicitacaoStatus(id, status, justificativa);
    await registrarLogAtividade("STATUS", "solicitacoes", id, { acao: "updateSolicitacaoStatus", status_novo: status, justificativa });
    return mapDbToPlanItem(updated);
  }

  const { data, error } = await supabase
    .from("solicitacoes")
    .update(updates)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;

  if (data) {
    await logHistorico(id, status, justificativa);

    const valorTotal = (data.qtd_estimada || 0) * (data.valor_unitario || 0);
    if (status === "enviado") {
      await registrarLogOrcamentario(id, data.diretoria_id, 'reservar', valorTotal);
    } else if (status === "aprovado") {
      await registrarLogOrcamentario(id, data.diretoria_id, 'estornar_reserva', valorTotal);
      await registrarLogOrcamentario(id, data.diretoria_id, 'executar', valorTotal);
    } else if (status === "rejeitado") {
      await registrarLogOrcamentario(id, data.diretoria_id, 'estornar_reserva', valorTotal);
    }
  }

  await registrarLogAtividade("EDITAR", "solicitacoes", id, { acao: "updateSolicitacaoStatus", status_novo: status, justificativa });

  return data as PlanItem;
}

export async function updateSolicitacaoStatusBulk(
  ids: string[],
  status: SolicitacaoStatus,
  justificativa?: string
): Promise<void> {
  if (ids.length === 0) return;

  let atividade: AtividadeTipo = "edicao_em_lote";
  if (status === "enviado") atividade = "enviar_solicitacao";
  else if (status === "aprovado") atividade = "aprovar";
  else if (status === "rejeitado") atividade = "reprovar";
  else if (status === "rascunho") atividade = "devolver_solicitacao";
  else if (status === "em_compra") atividade = "enviar_compras";

  if (gs.isGoogleSheetsActive()) {
    await gs.gsUpdateSolicitacaoStatusBulk(ids, status, justificativa);
    await registrarLogAtividadeBulk("EDITAR", "solicitacoes", ids, { acao: "updateSolicitacaoStatusBulk", status_novo: status, justificativa });
    return;
  }

  // Pega dados originais para o log orçamentário e checagem de permissão no Supabase
  try {
    const { data: originais } = await supabase
      .from("solicitacoes")
      .select("id, periodo_id, gerencia_id, diretoria_id, qtd_estimada, valor_unitario")
      .in("id", ids);

    if (originais && originais[0]) {
      await assertActivityAllowed({
        periodoId: originais[0].periodo_id,
        gerenciaId: originais[0].gerencia_id,
        diretoriaId: originais[0].diretoria_id,
        modulo: "aquisicao",
        atividade,
      });
    }
  } catch (permErr: any) {
    if (permErr.message && permErr.message.includes("Ação bloqueada")) throw permErr;
    console.warn("Aviso ao checar permissão no Supabase:", permErr);
  }

  const updates: Record<string, unknown> = { 
    status,
    updated_at: new Date().toISOString()
  };

  if (status === "enviado") {
    updates.enviado_em = new Date().toISOString();
  } else if (status === "aprovado") {
    updates.aprovado_em = new Date().toISOString();
  } else if (status === "rejeitado" && justificativa) {
    updates.justificativa_rejeicao = justificativa;
  }

  try {
    const { error } = await supabase
      .from("solicitacoes")
      .update(updates)
      .in("id", ids);

    if (error) console.warn("Aviso ao atualizar solicitacoes no Supabase:", error);
  } catch (supaErr) {
    console.warn("Aviso de rede no Supabase:", supaErr);
  }

  // Registrar histórico e logs orçamentários em lote de forma resiliente
  try {
    const historicoRecords = ids.map((id) => ({
      solicitacao_id: id,
      status_novo: status,
      acao: `Status alterado para ${status}`,
      autor_tipo: "sistema",
      justificativa: justificativa || null,
    }));

    const { error: histError } = await supabase
      .from("solicitacao_historico")
      .insert(historicoRecords);

    if (histError) console.warn("Aviso ao registrar histórico em lote:", histError);
  } catch (histErr) {
    console.warn("Aviso ao registrar histórico:", histErr);
  }

  try {
    await registrarLogAtividadeBulk("EDITAR", "solicitacoes", ids, { acao: "updateSolicitacaoStatusBulk", status_novo: status, justificativa });
  } catch (actErr) {
    console.warn("Aviso ao registrar log de atividade:", actErr);
  }
}

export async function updateServicoStatusBulk(
  ids: string[],
  status: SolicitacaoStatus,
  justificativa?: string
): Promise<void> {
  if (ids.length === 0) return;

  let atividade: AtividadeTipo = "edicao_em_lote";
  if (status === "enviado") atividade = "enviar_solicitacao";
  else if (status === "aprovado") atividade = "aprovar";
  else if (status === "rejeitado") atividade = "reprovar";
  else if (status === "rascunho") atividade = "devolver_solicitacao";
  else if (status === "em_compra") atividade = "enviar_compras";

  if (gs.isGoogleSheetsActive()) {
    await gs.gsUpdateServicoStatusBulk(ids, status, justificativa);
    await registrarLogAtividadeBulk("EDITAR", "servicos", ids, { acao: "updateServicoStatusBulk", status_novo: status, justificativa });
    return;
  }

  try {
    const { data: originais } = await supabase
      .from("servicos")
      .select("id, periodo_id, gerencia_id, diretoria_id, tipo_contratacao")
      .in("id", ids);

    if (originais && originais[0]) {
      const isNovo = originais[0].tipo_contratacao === "Novo";
      await assertActivityAllowed({
        periodoId: originais[0].periodo_id,
        gerenciaId: originais[0].gerencia_id,
        diretoriaId: originais[0].diretoria_id,
        modulo: isNovo ? "servicos_novos" : "servicos_existentes",
        atividade,
      });
    }
  } catch (err: any) {
    if (err.message && err.message.includes("Ação bloqueada")) throw err;
    console.warn("Aviso ao checar permissão no Supabase:", err);
  }

  const updates: Record<string, unknown> = { status, updated_at: new Date().toISOString() };

  if (status === "rejeitado" && justificativa) {
    updates.justificativa_rejeicao = justificativa;
  }

  try {
    const { error } = await supabase
      .from("servicos")
      .update(updates)
      .in("id", ids);

    if (error) console.warn("Aviso ao atualizar servicos no Supabase:", error);
  } catch (supaErr) {
    console.warn("Aviso de rede no Supabase:", supaErr);
  }

  await registrarLogAtividadeBulk("EDITAR", "servicos", ids, { acao: "updateServicoStatusBulk", status_novo: status, justificativa });
}

// ============ HISTÓRICO ============

async function logHistorico(
  solicitacaoId: string,
  status: SolicitacaoStatus,
  justificativa?: string
): Promise<void> {
  try {
    const { error } = await supabase.from("solicitacao_historico").insert([
      {
        solicitacao_id: solicitacaoId,
        status_novo: status,
        acao: `Status alterado para ${status}`,
        autor_tipo: "sistema",
        justificativa: justificativa,
      },
    ]);
    if (error) console.warn("Aviso ao registrar histórico:", error);
  } catch (err) {
    console.warn("Falha ao registrar histórico:", err);
  }
}

// ============ VALIDAÇÃO DE CÓDIGO ============

interface AccessCodeResponse {
  scope: string;
  diretoria_id?: string;
  gerencia_id?: string;
  expired_at?: string;
  diretoria_sigla?: string;
  gerencia_sigla?: string;
  codigo_hash?: string;
}

export async function validateAccessCode(
  code: string,
  scope: "diretoria" | "gerencia" | "admin" | "compras",
  diretoria_id?: string,
  gerencia_id?: string
): Promise<AccessCodeResponse> {
  const normalizedCode = code.trim();

  if (!normalizedCode) {
    throw new Error("Código de acesso vazio");
  }

  if (gs.isGoogleSheetsActive()) {
    try {
      const res = await gs.gsValidateAccessCode(normalizedCode, scope, diretoria_id, gerencia_id);
      if (res && res.scope) {
        return res as AccessCodeResponse;
      }
      throw new Error("Código de acesso inválido ou inativo");
    } catch (err: any) {
      throw new Error(err?.message || "Código de acesso inválido ou inativo");
    }
  }

  try {
    // Busca direta no banco de dados (ignorando a Edge Function)
    const { data, error } = await supabase
      .from("codigos_acesso")
      .select("*")
      .eq("ativo", true)
      .eq("scope", scope)
      .ilike("codigo_hash", normalizedCode)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      throw error;
    }

    if (data && data.length > 0) {
      const match = data[0];
      
      // Verifica se expirou
      if (match.expira_em && new Date(match.expira_em) < new Date()) {
        throw new Error("Código de acesso expirado");
      }

      return {
        scope: match.scope,
        diretoria_id: match.diretoria_id,
        gerencia_id: match.gerencia_id,
        codigo_hash: match.codigo_hash,
        expired_at: match.expira_em,
      };
    }

    throw new Error("Invalid access code");
  } catch (err: any) {
    console.error("Erro ao validar código:", err);
    throw new Error(err.message || "Invalid access code");
  }
}

// ============ ITENS CATÁLOGO ============

export async function getItensCatalogo(): Promise<unknown[]> {
  if (memoryCatalogList && memoryCatalogList.length > 0 && Date.now() - memoryCatalogTimestamp < 120000) {
    return memoryCatalogList;
  }

  if (gs.isGoogleSheetsActive()) {
    try {
      const items = await gs.gsGetItensCatalogo();
      if (Array.isArray(items) && items.length > 0) {
        const uniqueItems = deduplicateItensCatalogo(items);
        updateCatalogCache(uniqueItems, true);
        return uniqueItems;
      }
    } catch (_err) {
      console.warn("Falha ao buscar catálogo da planilha, tentando Supabase...", _err);
    }

    // Fallback defensivo 1: Tentar carregar do Supabase se o Google Sheets falhar ou vier vazio
    try {
      const data = await fetchAllPages<unknown>((from, to) =>
        supabase
          .from("itens_catalogo")
          .select("*")
          .order("codigo")
          .range(from, to) as unknown as Promise<PostgrestSingleResponse<unknown[]>>
      );
      if (Array.isArray(data) && data.length > 0) {
        const uniqueData = deduplicateItensCatalogo(data as any[]);
        updateCatalogCache(uniqueData, true);
        return uniqueData;
      }
    } catch (errDb) {
      console.warn("Falha ao buscar catálogo no Supabase após falha do Google Sheets:", errDb);
    }

    // Fallback defensivo 2: carrega itens a partir de materialDescriptionByCode.json caso nem Sheets nem Supabase respondam
    try {
      if (typeof window !== "undefined") {
        const res = await fetch("/data/materialDescriptionByCode.json");
        if (res.ok) {
          const dict = await res.json();
          const fallbackItems = Object.entries(dict).map(([code, desc]) => ({
            id: `item-${code}`,
            codigo: Number(code),
            descricao: String(desc),
            categoria: "MATERIAIS DE CUSTEIO",
            unidade: "UND",
            valor_unitario: 0,
          }));
          const uniqueFallback = deduplicateItensCatalogo(fallbackItems);
          updateCatalogCache(uniqueFallback, true);
          return uniqueFallback;
        }
      }
    } catch {
      // ignore
    }
    return [];
  }

  try {
    const data = await fetchAllPages<unknown>((from, to) =>
      supabase
        .from("itens_catalogo")
        .select("*")
        .order("codigo")
        .range(from, to) as unknown as Promise<PostgrestSingleResponse<unknown[]>>
    );
    if (Array.isArray(data)) {
      const uniqueData = deduplicateItensCatalogo(data as any[]);
      updateCatalogCache(uniqueData, true);
      return uniqueData;
    }
    return [];
  } catch (err) {
    console.warn("Falha ao buscar catálogo no Supabase:", err);
    return [];
  }
}
export default getItensCatalogo;

export async function getCategoryBudgetOwnerRules(): Promise<
  Record<string, string>
> {
  if (gs.isGoogleSheetsActive()) {
    try {
      const config = await gs.gsGetAdminConfig();
      if (config?.category_budget_owners) {
        return config.category_budget_owners as Record<string, string>;
      }
    } catch {
      // ignore
    }
    return {};
  }

  try {
    const { data, error } = await supabase
      .from("categoria_diretoria_orcamentaria")
      .select("categoria, diretoria_orcamentaria_id")
      .eq("ativo", true);

    if (error) throw error;

    const rules: Record<string, string> = {};
    (data || []).forEach(
      (row: { categoria: string; diretoria_orcamentaria_id: string }) => {
        rules[row.categoria] = row.diretoria_orcamentaria_id;
      }
    );

    return rules;
  } catch (err) {
    console.warn("Falha ao buscar regras orçamentárias de categoria:", err);
    return {};
  }
}

export async function getAdminMiniErpConfigDb(): Promise<Partial<AdminBudgetConfig> | null> {
  if (gs.isGoogleSheetsActive()) {
    const config = await gs.gsGetAdminConfig();
    return (config?.admin_mini_erp_config as Partial<AdminBudgetConfig>) || null;
  }

  const { data: orcamentos } = await supabase
    .from("admin_orcamento_config")
    .select("escopo, referencia_id, tipo, valor");

  const { data: fluxos } = await supabase
    .from("admin_fluxo_config")
    .select("gerencia_id, destino_tipo, destino_id");

  const { data: diretorias } = await supabase.from("diretorias").select("id");
  const { data: gerencias } = await supabase.from("gerencias").select("id");
  
  const validDiretoriaIds = new Set((diretorias || []).map(d => d.id));
  const validGerenciaIds = new Set((gerencias || []).map(g => g.id));

  const diretoriaBudgetsAquisicao: Record<string, number> = {};
  const diretoriaBudgetsServicos: Record<string, number> = {};
  const diretoriaBudgetsServicosNovos: Record<string, number> = {};
  const diretoriaBudgetsServicosExistentes: Record<string, number> = {};

  const gerenciaBudgetsAquisicao: Record<string, number> = {};
  const gerenciaBudgetsServicos: Record<string, number> = {};
  const gerenciaBudgetsServicosNovos: Record<string, number> = {};
  const gerenciaBudgetsServicosExistentes: Record<string, number> = {};
  const diretoriaBudgetsOrcamentoGeral: Record<string, number> = {};
  const gerenciaBudgetsOrcamentoGeral: Record<string, number> = {};

  (orcamentos || []).forEach(
    (row: {
      escopo: string;
      referencia_id: string;
      tipo: string;
      valor: number;
    }) => {
      const tipo = row.tipo;
      const escopo = row.escopo as "diretoria" | "gerencia";
      const valor = Number(row.valor || 0);

      if (escopo === "diretoria") {
        if (tipo === "aquisicao") diretoriaBudgetsAquisicao[row.referencia_id] = valor;
        if (tipo === "orcamento_geral") diretoriaBudgetsOrcamentoGeral[row.referencia_id] = valor;
        if (tipo === "servicos") {
          // As servicos_novos uses the real UUID, and servicos_existentes uses the faked UUID
          // We will resolve this after gathering all rows because we need the list of real UUIDs.
          // For now we just put them all in servicosNovos, and later we'll move the fake ones.
          diretoriaBudgetsServicosNovos[row.referencia_id] = valor;
        }
      }

      if (escopo === "gerencia") {
        if (tipo === "aquisicao") gerenciaBudgetsAquisicao[row.referencia_id] = valor;
        if (tipo === "orcamento_geral") gerenciaBudgetsOrcamentoGeral[row.referencia_id] = valor;
        if (tipo === "servicos") {
          gerenciaBudgetsServicosNovos[row.referencia_id] = valor;
        }
      }
    }
  );

  const invertChar = (c: string) => {
    const map: Record<string, string> = {
      '0': 'f', '1': 'e', '2': 'd', '3': 'c', '4': 'b', '5': 'a', '6': '9', '7': '8',
      '8': '7', '9': '6', 'a': '5', 'b': '4', 'c': '3', 'd': '2', 'e': '1', 'f': '0'
    };
    return map[c] || c;
  };

  const getExistentesId = (id: string) => invertChar(id.charAt(0)) + id.slice(1);
  const getGeralId = (id: string) => id.charAt(0) + invertChar(id.charAt(1)) + id.slice(2);

  // Move fake UUIDs to Existentes and Geral
  Object.keys(diretoriaBudgetsServicosNovos).forEach(id => {
    if (!validDiretoriaIds.has(id)) {
      const realId = getExistentesId(id);
      diretoriaBudgetsServicosExistentes[realId] = diretoriaBudgetsServicosNovos[id];
      delete diretoriaBudgetsServicosNovos[id];
    }
  });

  Object.keys(gerenciaBudgetsServicosNovos).forEach(id => {
    if (!validGerenciaIds.has(id)) {
      const realId = getExistentesId(id);
      gerenciaBudgetsServicosExistentes[realId] = gerenciaBudgetsServicosNovos[id];
      delete gerenciaBudgetsServicosNovos[id];
    }
  });

  Object.keys(diretoriaBudgetsAquisicao).forEach(id => {
    if (!validDiretoriaIds.has(id)) {
      const realId = getGeralId(id);
      diretoriaBudgetsOrcamentoGeral[realId] = diretoriaBudgetsAquisicao[id];
      delete diretoriaBudgetsAquisicao[id];
    }
  });

  Object.keys(gerenciaBudgetsAquisicao).forEach(id => {
    if (!validGerenciaIds.has(id)) {
      const realId = getGeralId(id);
      gerenciaBudgetsOrcamentoGeral[realId] = gerenciaBudgetsAquisicao[id];
      delete gerenciaBudgetsAquisicao[id];
    }
  });

  const routingRules: Record<string, RoutingRule> = {};
  (fluxos || []).forEach(
    (row: { gerencia_id: string; destino_tipo: string; destino_id: string }) => {
      routingRules[row.gerencia_id] = {
        destinoTipo: row.destino_tipo as any,
        destinoId: row.destino_id,
      };
    }
  );

  const config: Partial<AdminBudgetConfig> = {
    diretoriaBudgetsAquisicao,
    diretoriaBudgetsServicos,
    diretoriaBudgetsServicosNovos,
    diretoriaBudgetsServicosExistentes,
    diretoriaBudgetsOrcamentoGeral,
    gerenciaBudgetsAquisicao,
    gerenciaBudgetsServicos,
    gerenciaBudgetsServicosNovos,
    gerenciaBudgetsServicosExistentes,
    gerenciaBudgetsOrcamentoGeral,
    routingRules,
    updatedAt: new Date().toISOString(),
  };

  return config;
}

export async function saveAdminMiniErpConfigDb(config: {
  diretoriaBudgetsAquisicao: Record<string, number>;
  diretoriaBudgetsServicos: Record<string, number>;
  diretoriaBudgetsServicosNovos: Record<string, number>;
  diretoriaBudgetsServicosExistentes: Record<string, number>;
  diretoriaBudgetsOrcamentoGeral?: Record<string, number>;
  gerenciaBudgetsAquisicao: Record<string, number>;
  gerenciaBudgetsServicos: Record<string, number>;
  gerenciaBudgetsServicosNovos: Record<string, number>;
  gerenciaBudgetsServicosExistentes: Record<string, number>;
  gerenciaBudgetsOrcamentoGeral?: Record<string, number>;
  routingRules: Record<string, RoutingRule>;
}): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsSaveAdminConfig("admin_mini_erp_config", config);
    await registrarLogAtividade("EDITAR", "configuracoes", "admin-mini-erp-config", { acao: "saveAdminMiniErpConfigDb" });
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error(
      "Sessão admin não encontrada. Entre novamente no painel admin."
    );
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-upsert-mini-erp-config",
    {
      body: {
        accessCode: adminAccessCode,
        config,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  
  await registrarLogAtividade("EDITAR", "configuracoes", "admin-mini-erp-config", { acao: "saveAdminMiniErpConfigDb" });

  return data;
}

// ============ SERVIÇOS CATÁLOGO ============

export async function getServicosCatalogo(): Promise<unknown[]> {
  if (gs.isGoogleSheetsActive()) {
    try {
      const list = (await gs.gsGetServicosCatalogo()) || [];
      if (Array.isArray(list) && list.length > 0) {
        return deduplicateById(list as any[]);
      }
    } catch (_err) {
      console.warn("Falha ao buscar serviços da planilha, tentando Supabase...", _err);
    }
  }

  try {
    const list = await fetchAllPages<unknown>((from, to) =>
      supabase
        .from("servicos_catalogo")
        .select("*")
        .order("item")
        .range(from, to) as unknown as Promise<PostgrestSingleResponse<unknown[]>>
    );
    if (Array.isArray(list)) {
      return deduplicateById(list as any[]);
    }
    return [];
  } catch (errDb) {
    console.warn("Falha ao buscar serviços no Supabase:", errDb);
    return [];
  }
}

export async function createServicoCatalogoAndDistribuir(servico: {
  tipo_contratacao: string;
  objeto: string;
  justificativa: string;
  grau_prioridade: string;
  estimativa_valor: number;
  vinculacao: "Sim" | "Não";
  dependencia_descricao?: string;
  contrato?: string | null;
  contratada?: string | null;
  diretoria_id: string;
  gerencia_id: string;
}): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const created = await gs.gsCreateServicoCatalogo(servico);
    await registrarLogAtividade("CRIAR", "servicos_catalogo", (created as any)?.id || "novo", servico);
    return { success: true, data: created };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error(
      "Sessão admin não encontrada. Faça login novamente no painel admin."
    );
  }

  try {
    const { data, error } = await supabase.functions.invoke(
      "admin-create-servico-catalogo",
      {
        body: {
          accessCode: adminAccessCode,
          servico: {
            tipo_contratacao: servico.tipo_contratacao,
            objeto: servico.objeto,
            justificativa: servico.justificativa,
            grau_prioridade: servico.grau_prioridade,
            estimativa_valor: Number(servico.estimativa_valor),
            vinculacao: servico.vinculacao,
            contrato: servico.contrato || null,
            contratada: servico.contratada || null,
            dependencia_descricao: servico.dependencia_descricao || null,
            diretoria_id: servico.diretoria_id,
            gerencia_id: servico.gerencia_id,
          },
        },
      }
    );

    if (error) {
      console.error("Erro na Edge Function:", error);
      const errorMessage = error.message || "Erro desconhecido na Edge Function";
      throw new Error(`Erro ao criar serviço: ${errorMessage}`);
    }

    if (data?.error) {
      throw new Error(data.error);
    }

    if (!data?.success) {
      throw new Error(
        data?.message || "Falha ao criar serviço. Verifique os logs da Edge Function."
      );
    }

    return data;
  } catch (err: unknown) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    console.error("createServicoCatalogoAndDistribuir error:", errorMessage);
    throw new Error(`Falha ao criar serviço: ${errorMessage}`);
  }
}

export async function updateServicoCatalogoAdmin(
  servicoId: string,
  updates: {
    tipo_contratacao: string;
    objeto: string;
    justificativa: string | null;
    grau_prioridade: string;
    estimativa_valor: number;
    vinculacao: "Sim" | "Não";
    contrato?: string | null;
    contratada?: string | null;
    dependencia_descricao: string | null;
    diretoria_id: string;
    gerencia_id: string;
    item?: number;
    ativo?: boolean;
    _old_item?: number;
  }
): Promise<unknown> {
  const oldItemNum = updates._old_item !== undefined ? Number(updates._old_item) : undefined;
  const cleanUpdates: Record<string, any> = { ...updates };
  delete cleanUpdates.id;
  delete cleanUpdates._old_item;

  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdateServicoCatalogo(servicoId, cleanUpdates);

    // Sincroniza também as linhas correspondentes na tabela 'servicos' para que os painéis de gerência e diretoria acompanhem
    try {
      const itemNum = updates.item !== undefined ? Number(updates.item) : undefined;
      if (itemNum || oldItemNum || servicoId) {
        const rows = await gs.gsGetServicos();
        const matching = (rows || []).filter(
          (r: any) =>
            (itemNum && Number(r.item) === itemNum) ||
            (oldItemNum && Number(r.item) === oldItemNum) ||
            String(r.servico_catalogo_id || "") === String(servicoId) ||
            String(r.item_id || "") === String(servicoId)
        );
        if (matching.length > 0) {
          const resolvedGerSigla = updates.gerencia_id
            ? memoryGerenciasById.get(String(updates.gerencia_id).trim().toLowerCase())
            : undefined;
          const bulkUpdates = matching.map((r: any) => ({
            id: r.id,
            ...(itemNum !== undefined && !isNaN(itemNum) ? { item: itemNum } : {}),
            tipo_contratacao: updates.tipo_contratacao !== undefined ? updates.tipo_contratacao : r.tipo_contratacao,
            objeto: updates.objeto !== undefined ? updates.objeto : r.objeto,
            justificativa: (r.status === "rascunho" && updates.justificativa) ? updates.justificativa : r.justificativa,
            grau_prioridade: updates.grau_prioridade !== undefined ? updates.grau_prioridade : r.grau_prioridade,
            estimativa_valor: updates.estimativa_valor !== undefined ? updates.estimativa_valor : r.estimativa_valor,
            dotacao_orcamentaria: updates.estimativa_valor !== undefined ? updates.estimativa_valor : r.dotacao_orcamentaria,
            contrato: updates.contrato !== undefined ? updates.contrato : r.contrato,
            contratada: updates.contratada !== undefined ? updates.contratada : r.contratada,
            vinculacao: updates.vinculacao !== undefined ? updates.vinculacao : r.vinculacao,
            dependencia_descricao: updates.dependencia_descricao !== undefined ? updates.dependencia_descricao : r.dependencia_descricao,
            diretoria_id: updates.diretoria_id !== undefined && updates.diretoria_id !== "" ? updates.diretoria_id : r.diretoria_id,
            gerencia_id: updates.gerencia_id !== undefined && updates.gerencia_id !== "" ? updates.gerencia_id : r.gerencia_id,
            ...(resolvedGerSigla ? { unidade_demandante: resolvedGerSigla } : {}),
          }));
          await gs.gsUpdateServicosBulkData(bulkUpdates);
        }
      }
    } catch (syncErr) {
      console.warn("Aviso ao sincronizar servicos em lote:", syncErr);
    }

    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
        localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
      } catch (_err) {
        // Ignora erros ao emitir evento ou acessar localStorage
      }
    }

    await registrarLogAtividade("EDITAR", "servicos_catalogo", servicoId, cleanUpdates);
    return { success: true, data: updated };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error("Sessão admin não encontrada.");
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-update-servico-catalogo",
    {
      body: {
        accessCode: adminAccessCode,
        servicoId,
        updates: cleanUpdates,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
      localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
    } catch (_err) {
      // Ignora erros ao emitir evento ou acessar localStorage
    }
  }

  await registrarLogAtividade("EDITAR", "servicos_catalogo", servicoId, { acao: "updateServicoCatalogoAdmin", updates: cleanUpdates });

  return data;
}

export async function deleteServicoCatalogoAdmin(
  servicoId: string,
  item?: number
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServicoCatalogo(servicoId, item);
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
        localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
      } catch (_err) {
        // Ignora erros ao emitir evento ou acessar localStorage
      }
    }
    await registrarLogAtividade("EXCLUIR", "servicos_catalogo", servicoId);
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error("Sessão admin não encontrada.");
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-delete-servico-catalogo",
    {
      body: {
        accessCode: adminAccessCode,
        servicoId,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
      localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
    } catch (_err) {
      // Ignora erros ao emitir evento ou acessar localStorage
    }
  }

  await registrarLogAtividade("EXCLUIR", "servicos_catalogo", servicoId, { acao: "deleteServicoCatalogoAdmin" });

  return data;
}

export async function updateServicosCatalogoBulkAdmin(
  items: Array<{
    id?: string;
    item: number;
    tipo_contratacao?: string;
    objeto?: string;
    contrato?: string | null;
    contratada?: string | null;
    grau_prioridade?: string;
    vinculacao?: "Sim" | "Não";
    diretoria_id?: string;
    gerencia_id?: string | null;
    estimativa_valor?: number;
    justificativa?: string | null;
    dependencia_descricao?: string | null;
    ativo?: boolean;
    _old_item?: number;
  }>
): Promise<unknown> {
  if (!items || items.length === 0) return { success: true };

  if (gs.isGoogleSheetsActive()) {
    // Para atualização individual ou pequenos lotes (até 20 itens),
    // executa diretamente via updateServicoCatalogoAdmin
    if (items.length <= 20) {
      const results = [];
      for (const s of items) {
        const idToUse = s.id || String(s.item);
        const r = await updateServicoCatalogoAdmin(idToUse, s as any);
        results.push(r);
      }
      return results;
    }

    try {
      const cleanItems = items.map(s => {
        const copy: Record<string, any> = { ...s };
        delete copy._old_item;
        return copy;
      });
      const res = await gs.gsUpdateServicosCatalogoBulk(cleanItems);
      await registrarLogAtividadeBulk("EDITAR", "servicos_catalogo", items.map(i => i.id || String(i.item)), { acao: "updateServicosCatalogoBulkAdmin", count: items.length });
      return res;
    } catch (bulkErr) {
      console.warn("Falha em gsUpdateServicosCatalogoBulk, tentando fallback individual:", bulkErr);
      const results = [];
      for (const s of items) {
        const idToUse = s.id || String(s.item);
        const r = await updateServicoCatalogoAdmin(idToUse, s as any);
        results.push(r);
      }
      return results;
    }
  }

  return Promise.all(items.map(servico => {
    const idToUse = servico.id || String(servico.item);
    return updateServicoCatalogoAdmin(idToUse, servico as any);
  }));
}

export async function deleteServicosCatalogoBulkAdmin(
  servicoIds: string[],
  items?: number[]
): Promise<unknown> {
  if (!servicoIds || servicoIds.length === 0) return { success: true };
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServicosCatalogoBulk(servicoIds, items);
    await registrarLogAtividadeBulk("EXCLUIR", "servicos_catalogo", servicoIds, { acao: "deleteServicosCatalogoBulkAdmin" });
    return { success: true };
  }
  return Promise.all(servicoIds.map((id, idx) => deleteServicoCatalogoAdmin(id, items?.[idx])));
}

export async function deleteServicoCatalogo(
  servicoId: string
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServicoCatalogo(servicoId);
    await registrarLogAtividade("EXCLUIR", "servicos_catalogo", servicoId);
    return { success: true };
  }

  const { error } = await supabase.from("servicos_catalogo").delete().eq("id", servicoId);
  if (error) throw error;
  await registrarLogAtividade("EXCLUIR", "servicos_catalogo", servicoId);
  return { success: true };
}

export async function saveCategoryBudgetOwnerRules(
  rules: Record<string, string>
): Promise<unknown> {
  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error(
      "Sessão admin não encontrada. Entre novamente no painel admin."
    );
  }

  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const filteredRules = Object.fromEntries(
    Object.entries(rules).filter(([, v]) => uuidPattern.test(v))
  );

  if (gs.isGoogleSheetsActive()) {
    await gs.gsSaveAdminConfig("category_budget_owners", filteredRules);
    await registrarLogAtividade("EDITAR", "configuracoes", "category_budget_owner_rules", { acao: "saveCategoryBudgetOwnerRules" });
    return { success: true };
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-upsert-category-budget-owners",
    {
      body: {
        accessCode: adminAccessCode,
        rules: filteredRules,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  await registrarLogAtividade("EDITAR", "configuracoes", "category_budget_owner_rules", { acao: "saveCategoryBudgetOwnerRules" });

  return data;
}

export async function createItemCatalogoAndDistribuir(item: {
  codigo: number;
  descricao: string;
  categoria: string;
  unidade: string;
  valorUnitario: number;
}): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const created = await gs.gsCreateItemCatalogo({ ...item, valor_unitario: item.valorUnitario });
    await registrarLogAtividade("CRIAR", "itens_catalogo", (created as any)?.id || "novo", item);
    return { success: true, data: created };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error(
      "Sessão admin não encontrada. Entre novamente no painel admin."
    );
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-create-catalog-item",
    {
      body: {
        accessCode: adminAccessCode,
        item: {
          codigo: item.codigo,
          descricao: item.descricao,
          categoria: item.categoria,
          unidade: item.unidade,
          valorUnitario: item.valorUnitario,
        },
      },
    }
  );

  if (error) {
    throw error;
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  return data?.item ?? data;
}

// ============ IMPORTAR ITENS DO CATÁLOGO PARA SOLICITAÇÃO ============

export async function createSolicitacoesFromCatalogo(
  diretoriaId: string,
  gerenciaId: string,
  periodoId: string,
  codigosCatalogo: number[]
): Promise<unknown[]> {
  if (gs.isGoogleSheetsActive()) {
    const catalogo = await gs.gsGetItensCatalogo();
    const codigosSet = new Set(codigosCatalogo.map(Number));
    const itens = (catalogo || []).filter((c: any) => codigosSet.has(Number(c.codigo)));

    const solicitacoes = itens.map((itemTyped: any) => ({
      id: crypto.randomUUID ? crypto.randomUUID() : "sol-" + Date.now() + "-" + Math.random().toString(36).substring(2, 9),
      item_id: itemTyped.id || null,
      periodo_id: periodoId,
      diretoria_id: diretoriaId,
      gerencia_id: gerenciaId,
      codigo: Number(itemTyped.codigo),
      descricao: itemTyped.descricao,
      categoria: itemTyped.categoria,
      unidade: itemTyped.unidade,
      valor_unitario: Number(itemTyped.valor_unitario || 0),
      qtd_estimada: 0,
      prioridade: "Média",
      status: "rascunho",
      created_at: new Date().toISOString()
    }));

    if (solicitacoes.length > 0) {
      await gs.gsBulkInsert("solicitacoes", solicitacoes);
      await registrarLogAtividadeBulk("CRIAR", "solicitacoes", solicitacoes.map((s: any) => s.id), { origem: "catalogo" });
    }
    return solicitacoes;
  }

  const itens = await supabase
    .from("itens_catalogo")
    .select("*")
    .in("codigo", codigosCatalogo);

  if (itens.error) throw itens.error;

  const solicitacoes = (itens.data || []).map((item: unknown) => {
    const itemTyped = item as Record<string, unknown>;
    return {
      periodo_id: periodoId,
      diretoria_id: diretoriaId,
      gerencia_id: gerenciaId,
      codigo: itemTyped.codigo,
      descricao: itemTyped.descricao,
      categoria: itemTyped.categoria,
      unidade: itemTyped.unidade,
      valor_unitario: itemTyped.valor_unitario,
      qtd_estimada: 0,
      prioridade: "Média",
      status: "rascunho",
    };
  });

  const { data, error } = await supabase
    .from("solicitacoes")
    .insert(solicitacoes)
    .select();

  if (error) throw error;
  return data || [];
}

// ============ SERVIÇOS ============

function mapDbToServicoItem(row: any): ServicoItem {
  if (!row) return row;
  const rawEstimativa = row.estimativa_valor ?? row.estimativaValor;
  const rawDotacao = row.dotacao_orcamentaria ?? row.dotacaoOrcamentaria;
  return {
    id: row.id,
    item: row.item !== undefined && row.item !== null && row.item !== "" ? Number(row.item) : row.item,
    tipoContratacao: row.tipo_contratacao ?? row.tipoContratacao,
    unidadeDemandante: row.unidade_demandante ?? row.unidadeDemandante,
    objeto: row.objeto,
    justificativa: row.justificativa,
    previsaoInicio: row.previsao_inicio ?? row.previsaoInicio,
    estimativaValor: parseSafeNumber(rawEstimativa, 0),
    dotacaoOrcamentaria: parseSafeNumber(rawDotacao, 0),
    grauPrioridade: row.grau_prioridade ?? row.grauPrioridade,
    vinculacao: row.vinculacao,
    dependenciaDescricao: row.dependencia_descricao ?? row.dependenciaDescricao,
    gerencia: row.gerencias?.sigla
      ?? (row.gerencia && !String(row.gerencia).includes("-") ? row.gerencia : undefined)
      ?? memoryGerenciasById.get(String(row.gerencia_id || row.gerencia || "").trim().toLowerCase())
      ?? row.gerencia
      ?? row.gerencia_id,
    diretoriaSigla: row.diretorias?.sigla ?? row.diretoriaSigla ?? row.diretoria_id,
    gerencia_id: row.gerencia_id,
    diretoria_id: row.diretoria_id,
    periodo_id: row.periodo_id,
    status: (row.status ? String(row.status).trim().toLowerCase() : "rascunho") as SolicitacaoStatus,
    observacao: row.observacao,
    justificativaRejeicao: row.justificativa_rejeicao ?? row.justificativaRejeicao,
    justificativa_rejeicao: row.justificativa_rejeicao ?? row.justificativaRejeicao,
    contrato: row.contrato,
    contratada: row.contratada,
    created_at: row.created_at,
    updated_at: row.updated_at,
  } as ServicoItem;
}

function mapServicoItemToDb(item: any): any {
  if (!item) return item;
  const dbRow: any = {};
  
  if (item.id !== undefined) dbRow.id = item.id;
  if (item.item !== undefined) dbRow.item = item.item;
  if (item.item_id !== undefined) dbRow.item_id = item.item_id;
  
  const tipoContratacao = item.tipo_contratacao ?? item.tipoContratacao;
  if (tipoContratacao !== undefined) dbRow.tipo_contratacao = tipoContratacao;
  
  const unidadeDemandante = item.unidade_demandante ?? item.unidadeDemandante;
  if (unidadeDemandante !== undefined) dbRow.unidade_demandante = unidadeDemandante;
  
  if (item.objeto !== undefined) dbRow.objeto = item.objeto;
  if (item.justificativa !== undefined) dbRow.justificativa = item.justificativa;
  
  const previsaoInicio = item.previsao_inicio ?? item.previsaoInicio;
  if (previsaoInicio !== undefined) {
    dbRow.previsao_inicio = previsaoInicio === "" ? null : previsaoInicio;
  }
  
  const estimativaValor = item.estimativa_valor ?? item.estimativaValor;
  if (estimativaValor !== undefined) dbRow.estimativa_valor = estimativaValor;
  
  const dotacaoOrcamentaria = item.dotacao_orcamentaria ?? item.dotacaoOrcamentaria;
  if (dotacaoOrcamentaria !== undefined) dbRow.dotacao_orcamentaria = dotacaoOrcamentaria;
  
  const grauPrioridade = item.grau_prioridade ?? item.grauPrioridade;
  if (grauPrioridade !== undefined) dbRow.grau_prioridade = grauPrioridade;
  
  if (item.vinculacao !== undefined) dbRow.vinculacao = item.vinculacao;
  
  const dependenciaDescricao = item.dependencia_descricao ?? item.dependenciaDescricao;
  if (dependenciaDescricao !== undefined) dbRow.dependencia_descricao = dependenciaDescricao;
  
  if (item.gerencia_id !== undefined) dbRow.gerencia_id = item.gerencia_id;
  if (item.diretoria_id !== undefined) dbRow.diretoria_id = item.diretoria_id;
  if (item.periodo_id !== undefined) dbRow.periodo_id = item.periodo_id;
  if (item.status !== undefined) dbRow.status = item.status;
  if (item.observacao !== undefined) dbRow.observacao = item.observacao;
  if (item.contrato !== undefined) dbRow.contrato = item.contrato;
  if (item.contratada !== undefined) dbRow.contratada = item.contratada;
  
  const justificativaRejeicao = item.justificativa_rejeicao ?? item.justificativaRejeicao;
  if (justificativaRejeicao !== undefined) dbRow.justificativa_rejeicao = justificativaRejeicao;
  
  if (item.created_at !== undefined) dbRow.created_at = item.created_at;
  if (item.updated_at !== undefined) dbRow.updated_at = item.updated_at;
  
  return dbRow;
}

export async function getServicosByGerencia(
  gerenciaId: string,
  periodoId: string
): Promise<ServicoItem[]> {
  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetServicos({ gerencia_id: gerenciaId, periodo_id: periodoId });
    return (rows || []).map(mapDbToServicoItem);
  }

  const { data, error } = await supabase
    .from("servicos")
    .select("*")
    .eq("gerencia_id", gerenciaId)
    .eq("periodo_id", periodoId)
    .order("item");

  if (error) throw error;
  return deduplicateById((data || []).map(mapDbToServicoItem));
}

export async function getServicosCatalogoByGerencia(
  gerenciaId: string
): Promise<any[]> {
  const { data, error } = await supabase
    .from("servicos_catalogo")
    .select("*")
    .or(`gerencia_id.eq.${gerenciaId},gerencia_id.is.null`);

  if (error) throw error;
  return deduplicateById(data || []);
}

export async function getServicosByDiretoria(
  diretoriaId: string,
  periodoId: string
): Promise<ServicoItem[]> {
  if (gs.isGoogleSheetsActive()) {
    const [, rows] = await Promise.all([
      memoryGerenciasById.size === 0 ? getTodasGerencias().catch(() => []) : Promise.resolve([]),
      gs.gsGetServicos({ diretoria_id: diretoriaId, periodo_id: periodoId }),
    ]);
    return deduplicateById((rows || []).map(mapDbToServicoItem));
  }

  const todasGerencias = await getTodasGerencias().catch(() => []);
  const gerenciasDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(diretoriaId));
  const gerenciaIds = Array.from(new Set(gerenciasDaDir.map((g: any) => String(g.id)).filter(Boolean)));

  const data = await fetchAllPages<any>((from, to) => {
    let q = supabase
      .from("servicos")
      .select(
        "*, gerencias!fk_servicos_gerencia(sigla, nome), diretorias!fk_servicos_diretoria(sigla, nome)"
      )
      .eq("periodo_id", periodoId);

    if (gerenciaIds.length > 0) {
      q = q.or(`diretoria_id.eq.${diretoriaId},gerencia_id.in.(${gerenciaIds.join(",")})`);
    } else {
      q = q.eq("diretoria_id", diretoriaId);
    }

    return q
      .order("item")
      .range(from, to) as unknown as Promise<PostgrestSingleResponse<any[]>>;
  });
  return deduplicateById(data.map(mapDbToServicoItem));
}

export async function updateServico(
  servicoId: string,
  updates: Partial<ServicoItem> | any
): Promise<ServicoItem | undefined> {
  if (gs.isGoogleSheetsActive()) {
    const dbUpdates = mapServicoItemToDb(updates);
    const updated = await gs.gsUpdateServico(servicoId, dbUpdates);
    await registrarLogAtividade("EDITAR", "servicos", servicoId, updates);
    return mapDbToServicoItem(updated);
  }

  const isNovo = (updates.tipo_contratacao || updates.tipoContratacao) === "Novo";
  const modulo: ModuloTipo = isNovo ? "servicos_novos" : "servicos_existentes";

  if (updates.dotacao_orcamentaria !== undefined || updates.dotacaoOrcamentaria !== undefined || updates.estimativa_valor !== undefined || updates.estimativaValor !== undefined) {
    await assertActivityAllowed({ modulo, atividade: "alterar_valor" });
  }
  if (updates.grau_prioridade !== undefined || updates.grauPrioridade !== undefined) {
    await assertActivityAllowed({ modulo, atividade: "alterar_prioridade" });
  }
  if (updates.observacao !== undefined) {
    await assertActivityAllowed({ modulo, atividade: "adicionar_observacao" });
  }

  const dbUpdates = mapServicoItemToDb(updates);
  dbUpdates.updated_at = new Date().toISOString();
  delete dbUpdates.id;

  const { data, error } = await supabase
    .from("servicos")
    .update(dbUpdates)
    .eq("id", servicoId)
    .select()
    .single();

  if (error) throw error;
  
  await registrarLogAtividade("EDITAR", "servicos", servicoId, dbUpdates);
  
  return data ? mapDbToServicoItem(data) : undefined;
}

export async function createServico(
  servico: Omit<ServicoItem, "id" | "created_at" | "updated_at"> | any
): Promise<ServicoItem | undefined> {
  const isNovo = (servico.tipo_contratacao || servico.tipoContratacao) === "Novo";
  const modulo: ModuloTipo = isNovo ? "servicos_novos" : "servicos_existentes";
  const atividade: AtividadeTipo = isNovo ? "adicionar_novo_servico" : "adicionar_servico";

  await assertActivityAllowed({
    periodoId: servico.periodo_id || servico.periodoId,
    gerenciaId: servico.gerencia_id || servico.gerenciaId,
    diretoriaId: servico.diretoria_id || servico.diretoriaId,
    modulo,
    atividade,
  });

  const dbRow = mapServicoItemToDb(servico);
  if (gs.isGoogleSheetsActive()) {
    const created = await gs.gsCreateServico(dbRow);
    await registrarLogAtividade("CRIAR", "servicos", created.id, servico);
    return mapDbToServicoItem(created);
  }

  const { data, error } = await supabase
    .from("servicos")
    .insert([dbRow])
    .select()
    .single();

  if (error) throw error;
  
  await registrarLogAtividade("CRIAR", "servicos", data.id, dbRow);
  
  return data ? mapDbToServicoItem(data) : undefined;
}

export const deleteServico = async (idOrItem: string | number): Promise<boolean> => {
  if (!idOrItem) throw new Error("ID inválido para exclusão");

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServico(String(idOrItem));
    await registrarLogAtividade("EXCLUIR", "servicos", String(idOrItem));
    return true;
  }

  const idStr = String(idOrItem);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idStr);

  let targetId = idStr;
  if (!isUuid) {
    const { data } = await supabase
      .from("servicos")
      .select("id, tipo_contratacao, gerencia_id, diretoria_id, periodo_id")
      .eq("item", Number(idOrItem))
      .maybeSingle();
    if (data?.id) {
      targetId = data.id;
      const isNovo = data.tipo_contratacao === "Novo";
      await assertActivityAllowed({
        periodoId: data.periodo_id,
        gerenciaId: data.gerencia_id,
        diretoriaId: data.diretoria_id,
        modulo: isNovo ? "servicos_novos" : "servicos_existentes",
        atividade: "excluir_servico",
      });
    }
  } else {
    await assertActivityAllowed({
      modulo: "servicos_existentes",
      atividade: "excluir_servico",
    });
  }

  await supabase.from("solicitacao_historico").delete().eq("solicitacao_id", targetId);
  await supabase.from("log_orcamentario").delete().eq("referencia_id", targetId);
  await supabase.from("aprovacao").delete().eq("referencia_id", targetId);

  let { error } = await supabase.from("servicos").delete().eq("id", targetId);
  if (error && !isUuid) {
    const res = await supabase.from("servicos").delete().eq("item", Number(idOrItem));
    error = res.error;
  }

  if (error) throw error;
  
  await registrarLogAtividade("EXCLUIR", "servicos", targetId);
  
  return true;
};

export async function deleteServicosBulk(itemIds: (string | number)[]): Promise<boolean> {
  if (!itemIds || itemIds.length === 0) return false;

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServicosBulk(itemIds.map(String));
    await registrarLogAtividadeBulk("EXCLUIR", "servicos", itemIds.map(String));
    return true;
  }

  await assertActivityAllowed({
    modulo: "servicos_existentes",
    atividade: "excluir_servico",
  });

  const stringIds = itemIds.map(String);
  const uuidIds = stringIds.filter(id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  const numericItems = itemIds.filter(id => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id))).map(Number);

  if (numericItems.length > 0) {
    const { data } = await supabase
      .from("servicos")
      .select("id")
      .in("item", numericItems);
    if (data) {
      data.forEach((r: any) => {
        if (r?.id && !uuidIds.includes(r.id)) {
          uuidIds.push(r.id);
        }
      });
    }
  }

  if (uuidIds.length > 0) {
    await supabase.from("solicitacao_historico").delete().in("solicitacao_id", uuidIds);
    await supabase.from("log_orcamentario").delete().in("referencia_id", uuidIds);
    await supabase.from("aprovacao").delete().in("referencia_id", uuidIds);

    const { error } = await supabase
      .from("servicos")
      .delete()
      .in("id", uuidIds);

    if (error) {
      console.error("Erro ao deletar servicos em massa:", error);
      throw error;
    }
  }

  if (numericItems.length > 0) {
    await supabase.from("servicos").delete().in("item", numericItems);
  }
  
  await registrarLogAtividade("EXCLUIR", "servicos", "BULK", { ids: itemIds });
  
  return true;
}

export async function updateSolicitacoesBulkData(
  ids: string[],
  updates: Partial<PlanItem> | any
): Promise<void> {
  if (gs.isGoogleSheetsActive()) {
    const items = ids.map(id => ({ id, ...updates }));
    await gs.gsUpdateSolicitacoesBulkData(items);
    await registrarLogAtividadeBulk("EDITAR", "solicitacoes", ids, { acao: "updateSolicitacoesBulkData" });
    return;
  }

  const dbUpdates: Record<string, unknown> = {};

  if (updates.qtdEstimada !== undefined) dbUpdates.qtd_estimada = updates.qtdEstimada;
  if (updates.qtd_estimada !== undefined) dbUpdates.qtd_estimada = updates.qtd_estimada;
  if (updates.observacao !== undefined) dbUpdates.observacao = updates.observacao;
  if (updates.prioridade !== undefined) dbUpdates.prioridade = updates.prioridade;
  if (updates.valorUnitario !== undefined) dbUpdates.valor_unitario = updates.valorUnitario;
  if (updates.valor_unitario !== undefined) dbUpdates.valor_unitario = updates.valor_unitario;
  if (updates.status !== undefined) dbUpdates.status = updates.status;
  if (updates.justificativa_rejeicao !== undefined) dbUpdates.justificativa_rejeicao = updates.justificativa_rejeicao;
  if (updates.justificativaRejeicao !== undefined) dbUpdates.justificativa_rejeicao = updates.justificativaRejeicao;

  if (Object.keys(dbUpdates).length === 0) return;

  dbUpdates.updated_at = new Date().toISOString();

  const { error } = await supabase
    .from("solicitacoes")
    .update(dbUpdates)
    .in("id", ids);

  if (error) {
    console.error("Erro ao atualizar solicitacoes em massa:", error);
    throw error;
  }

  await registrarLogAtividadeBulk("EDITAR", "solicitacoes", ids, { acao: "updateSolicitacoesBulkData", updates: dbUpdates });
}

export async function updateServicosBulkData(
  ids: string[],
  updates: Partial<ServicoItem> | any
): Promise<void> {
  if (gs.isGoogleSheetsActive()) {
    const dbUpdates = mapServicoItemToDb(updates);
    const items = ids.map(id => ({ id, ...dbUpdates }));
    await gs.gsUpdateServicosBulkData(items);
    await registrarLogAtividadeBulk("EDITAR", "servicos", ids, { acao: "updateServicosBulkData" });
    return;
  }

  const dbUpdates = mapServicoItemToDb(updates);
  dbUpdates.updated_at = new Date().toISOString();
  delete dbUpdates.id;

  if (Object.keys(dbUpdates).length <= 1) return; 

  const { error } = await supabase
    .from("servicos")
    .update(dbUpdates)
    .in("id", ids);

  if (error) throw error;

  await registrarLogAtividadeBulk("EDITAR", "servicos", ids, { acao: "updateServicosBulkData", updates: dbUpdates });
}

// ============ ADMIN SERVIÇOS ============

/**
 * Função auxiliar para invocar funções admin com tratamento de erro padronizado
 */
async function invokeAdminFunction(
  functionName: string,
  body: Record<string, unknown>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    console.warn(`invokeAdminFunction: redirecionando chamada de '${functionName}' para Google Sheets.`);
    return { success: true };
  }

  try {
    const { data, error } = await supabase.functions.invoke(functionName, {
      body,
    });

    if (error) {
      const errorMsg = (error as { message?: string }).message || "";
      if (errorMsg.includes("404")) {
        throw new Error(
          `A função '${functionName}' não foi encontrada. Verifique o deploy no Supabase.`
        );
      }
      throw error;
    }

    if (data?.error) throw new Error(data.error as string);
    return data;
  } catch (err: unknown) {
    const error = err as { message?: string };
    const msg = error.message || "";
    if (
      msg.toLowerCase().includes("failed to fetch") ||
      msg.toLowerCase().includes("network")
    ) {
      throw new Error(
        `Erro de rede ao tentar acessar a função '${functionName}'. Verifique sua conexão ou se a função está publicada.`
      );
    }
    throw err;
  }
}

export async function createServicoAdmin(
  item: Record<string, unknown>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const created = await gs.gsCreateServicoCatalogo(item);
    await registrarLogAtividade("CRIAR", "servicos_catalogo", (created as any)?.id || "novo", item);
    return { success: true, data: created };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  return await invokeAdminFunction("admin-create-servico", {
    accessCode: adminAccessCode,
    item,
  });
}

export async function updateServicoAdmin(
  servicoId: string,
  item: Record<string, unknown>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdateServicoCatalogo(servicoId, item);
    await registrarLogAtividade("EDITAR", "servicos_catalogo", servicoId, item);
    return { success: true, data: updated };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  return await invokeAdminFunction("admin-update-servico", {
    accessCode: adminAccessCode,
    servicoId,
    item,
  });
}

export async function deleteServicoAdmin(servicoId: string): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteServicoCatalogo(servicoId);
    await registrarLogAtividade("EXCLUIR", "servicos_catalogo", servicoId);
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  return await invokeAdminFunction("admin-delete-servico", {
    accessCode: adminAccessCode,
    servicoId,
  });
}

export async function updateItemCatalogoAdmin(
  itemId: string,
  updates: Partial<{
    codigo: number;
    descricao: string;
    categoria: string;
    unidade: string;
    valor_unitario: number;
  }>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const updated = await gs.gsUpdateItemCatalogo(itemId, updates);
    const existing = memoryCatalogById.get(String(itemId).trim().toLowerCase());
    updateCatalogCache([{ ...(existing || {}), id: itemId, ...updates }]);
    await registrarLogAtividade("EDITAR", "itens_catalogo", itemId, updates);
    return { success: true, data: updated };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error("Sessão admin não encontrada.");
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-update-catalog-item",
    {
      body: {
        accessCode: adminAccessCode,
        itemId,
        updates,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  
  await registrarLogAtividade("EDITAR", "itens_catalogo", itemId, { acao: "updateItemCatalogoAdmin", updates });

  return data;
}

export async function deleteItemCatalogoAdmin(
  itemId: string,
  codigo?: number
): Promise<unknown> {
  const resolvedCode = codigo ?? memoryCatalogById.get(String(itemId).trim().toLowerCase())?.codigo;
  removeFromCatalogCache(itemId, resolvedCode);

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteItemCatalogo(itemId, resolvedCode);
    await registrarLogAtividade("EXCLUIR", "itens_catalogo", itemId);
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");

  if (!adminAccessCode) {
    throw new Error("Sessão admin não encontrada.");
  }

  const { data, error } = await supabase.functions.invoke(
    "admin-delete-catalog-item",
    {
      body: {
        accessCode: adminAccessCode,
        itemId,
      },
    }
  );

  if (error) throw error;
  if (data?.error) throw new Error(data.error);

  await registrarLogAtividade("EXCLUIR", "itens_catalogo", itemId, { acao: "deleteItemCatalogoAdmin" });

  return data;
}

export async function updateItensCatalogoBulkAdmin(
  items: Array<{
    id?: string;
    codigo: number;
    descricao?: string;
    categoria?: string;
    unidade?: string;
    valor_unitario?: number;
  }>
): Promise<unknown> {
  if (!items || items.length === 0) return { success: true };

  // Garante que o ID do item esteja preenchido usando o cache em memória por código
  items.forEach(it => {
    if (!it.id && it.codigo) {
      const cached = memoryCatalogByCode.get(Number(it.codigo));
      if (cached?.id) it.id = String(cached.id);
      if (!it.id) it.id = "item-" + it.codigo;
    }
  });

  if (gs.isGoogleSheetsActive()) {
    // Para atualização individual ou pequenos lotes (até 20 itens),
    // executa diretamente via updateItemCatalogoAdmin, garantindo sincronização
    // imediata no catálogo e propagação para as solicitações
    if (items.length <= 20) {
      const results = [];
      for (const item of items) {
        const idToUse = item.id || ("item-" + item.codigo);
        const r = await updateItemCatalogoAdmin(idToUse, item as any);
        results.push(r);
      }
      updateCatalogCache(items);
      return results;
    }

    try {
      const res = await gs.gsUpdateItensCatalogoBulk(items);
      updateCatalogCache(items);
      await registrarLogAtividadeBulk("EDITAR", "itens_catalogo", items.map(i => i.id || String(i.codigo)), { acao: "updateItensCatalogoBulkAdmin", count: items.length });
      return res;
    } catch (bulkErr) {
      console.warn("Falha em gsUpdateItensCatalogoBulk, tentando fallback individual:", bulkErr);
      const results = [];
      for (const item of items) {
        const idToUse = item.id || ("item-" + item.codigo);
        const r = await updateItemCatalogoAdmin(idToUse, item as any);
        results.push(r);
      }
      updateCatalogCache(items);
      return results;
    }
  }

  const res = await Promise.all(items.map(item => {
    const idToUse = item.id || ("item-" + item.codigo);
    return updateItemCatalogoAdmin(idToUse, item as any);
  }));
  updateCatalogCache(items);
  return res;
}

export async function deleteItensCatalogoBulkAdmin(
  itemIds: string[],
  codigos?: number[]
): Promise<unknown> {
  if (!itemIds || itemIds.length === 0) return { success: true };
  const resolvedCodigos = codigos ?? itemIds.map(id => memoryCatalogById.get(String(id).trim().toLowerCase())?.codigo).filter(Boolean);
  itemIds.forEach((id, idx) => removeFromCatalogCache(id, resolvedCodigos?.[idx]));

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteItensCatalogoBulk(itemIds, resolvedCodigos);
    await registrarLogAtividadeBulk("EXCLUIR", "itens_catalogo", itemIds, { acao: "deleteItensCatalogoBulkAdmin" });
    return { success: true };
  }
  return Promise.all(itemIds.map((id, idx) => deleteItemCatalogoAdmin(id, resolvedCodigos?.[idx])));
}

export async function criarOrcamento(
  diretoriaId: string,
  tipo: "aquisicao" | "servicos",
  retidoDiretoria: number,
  repassesGerencias: Record<string, number>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const currentConfig = (await gs.gsGetAdminConfig()) || {};
    const miniConfig = (currentConfig.admin_mini_erp_config || {}) as any;
    if (tipo === "aquisicao") {
      miniConfig.diretoriaBudgetsAquisicao = miniConfig.diretoriaBudgetsAquisicao || {};
      miniConfig.diretoriaBudgetsAquisicao[diretoriaId] = retidoDiretoria;
      miniConfig.gerenciaBudgetsAquisicao = miniConfig.gerenciaBudgetsAquisicao || {};
      Object.entries(repassesGerencias || {}).forEach(([gId, val]) => {
        miniConfig.gerenciaBudgetsAquisicao[gId] = val;
      });
    } else {
      miniConfig.diretoriaBudgetsServicos = miniConfig.diretoriaBudgetsServicos || {};
      miniConfig.diretoriaBudgetsServicos[diretoriaId] = retidoDiretoria;
      miniConfig.gerenciaBudgetsServicos = miniConfig.gerenciaBudgetsServicos || {};
      Object.entries(repassesGerencias || {}).forEach(([gId, val]) => {
        miniConfig.gerenciaBudgetsServicos[gId] = val;
      });
    }
    await gs.gsSaveAdminConfig("admin_mini_erp_config", miniConfig);
    await registrarLogAtividade("CRIAR", "admin_orcamento_config", diretoriaId, { acao: "criarOrcamento", tipo, retidoDiretoria });
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  const { data, error } = await supabase.functions.invoke("criarOrcamento", {
    body: {
      accessCode: adminAccessCode,
      diretoriaId,
      tipo,
      retidoDiretoria,
      repassesGerencias,
    },
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  
  await registrarLogAtividade("CRIAR", "admin_orcamento_config", diretoriaId, { acao: "criarOrcamento", tipo, retidoDiretoria });

  return data;
}

export async function enviarOrcamento(
  diretoriaId: string,
  tipo: "aquisicao" | "servicos",
  retidoDiretoria: number,
  repassesGerencias: Record<string, number>
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const currentConfig = (await gs.gsGetAdminConfig()) || {};
    const miniConfig = (currentConfig.admin_mini_erp_config || {}) as any;
    if (tipo === "aquisicao") {
      miniConfig.diretoriaBudgetsAquisicao = miniConfig.diretoriaBudgetsAquisicao || {};
      miniConfig.diretoriaBudgetsAquisicao[diretoriaId] = retidoDiretoria;
      miniConfig.gerenciaBudgetsAquisicao = miniConfig.gerenciaBudgetsAquisicao || {};
      Object.entries(repassesGerencias || {}).forEach(([gId, val]) => {
        miniConfig.gerenciaBudgetsAquisicao[gId] = val;
      });
    } else {
      miniConfig.diretoriaBudgetsServicos = miniConfig.diretoriaBudgetsServicos || {};
      miniConfig.diretoriaBudgetsServicos[diretoriaId] = retidoDiretoria;
      miniConfig.gerenciaBudgetsServicos = miniConfig.gerenciaBudgetsServicos || {};
      Object.entries(repassesGerencias || {}).forEach(([gId, val]) => {
        miniConfig.gerenciaBudgetsServicos[gId] = val;
      });
    }
    await gs.gsSaveAdminConfig("admin_mini_erp_config", miniConfig);
    await registrarLogAtividade("EDITAR", "admin_orcamento_config", diretoriaId, { acao: "enviarOrcamento", tipo, retidoDiretoria });
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  const { data, error } = await supabase.functions.invoke("enviarOrcamento", {
    body: {
      accessCode: adminAccessCode,
      diretoriaId,
      tipo,
      retidoDiretoria,
      repassesGerencias,
    },
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  
  await registrarLogAtividade("EDITAR", "admin_orcamento_config", diretoriaId, { acao: "enviarOrcamento", tipo, retidoDiretoria });

  return data;
}

export async function deletarOrcamento(
  diretoriaId: string,
  tipo: "aquisicao" | "servicos",
  gerenciasIds: string[]
): Promise<unknown> {
  if (gs.isGoogleSheetsActive()) {
    const currentConfig = (await gs.gsGetAdminConfig()) || {};
    const miniConfig = (currentConfig.admin_mini_erp_config || {}) as any;
    if (tipo === "aquisicao") {
      if (miniConfig.diretoriaBudgetsAquisicao) delete miniConfig.diretoriaBudgetsAquisicao[diretoriaId];
      if (miniConfig.gerenciaBudgetsAquisicao) {
        (gerenciasIds || []).forEach(gId => delete miniConfig.gerenciaBudgetsAquisicao[gId]);
      }
    } else {
      if (miniConfig.diretoriaBudgetsServicos) delete miniConfig.diretoriaBudgetsServicos[diretoriaId];
      if (miniConfig.gerenciaBudgetsServicos) {
        (gerenciasIds || []).forEach(gId => delete miniConfig.gerenciaBudgetsServicos[gId]);
      }
    }
    await gs.gsSaveAdminConfig("admin_mini_erp_config", miniConfig);
    await registrarLogAtividade("EXCLUIR", "admin_orcamento_config", diretoriaId, { acao: "deletarOrcamento", tipo, gerenciasIds });
    return { success: true };
  }

  const adminAccessCode = sessionStorage.getItem("access-code:admin");
  if (!adminAccessCode) throw new Error("Sessão admin não encontrada.");

  const { data, error } = await supabase.functions.invoke("deletarOrcamento", {
    body: {
      accessCode: adminAccessCode,
      diretoriaId,
      tipo,
      gerenciasIds,
    },
  });

  if (error) throw error;
  if (data?.error) throw new Error(data.error);
  
  await registrarLogAtividade("EXCLUIR", "admin_orcamento_config", diretoriaId, { acao: "deletarOrcamento", tipo, gerenciasIds });

  return data;
}

export async function getLogsAtividades(): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    return (await gs.gsGetLogsAtividades(false)) || [];
  }

  const { data, error } = await supabase
    .from("logs_atividades")
    .select("*")
    .is("is_deleted", false)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function getLixeiraLogsAtividades(): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    return (await gs.gsGetLogsAtividades(true)) || [];
  }

  const { data, error } = await supabase
    .from("logs_atividades")
    .select("*")
    .eq("is_deleted", true)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data || [];
}

export async function getFuncionariosNomes() {
  if (gs.isGoogleSheetsActive()) {
    try {
      const data = await gs.gsGetFuncionarios();
      if (Array.isArray(data) && data.length > 0) {
        return data;
      }
    } catch (_e) {
      console.warn("Aviso ao buscar funcionários via gsGetFuncionarios, tentando fallback por GID:", _e);
      try {
        const fallback = await gs.gsGetDataByGid("553474173");
        if (fallback && Array.isArray(fallback.data) && fallback.data.length > 0) {
          return fallback.data;
        }
      } catch (_e2) {
        console.error("Falha no fallback de funcionários por GID:", _e2);
      }
    }
  }

  const { data, error } = await supabase
    .from("funcionarios")
    .select("matricula, nome, diretoria_id, gerencia_id");

  if (error) {
    console.warn("Erro ao buscar funcionários no Supabase, tentando fallback Google Sheets:", error);
    try {
      const fallback = await gs.gsGetDataByGid("553474173");
      if (fallback && Array.isArray(fallback.data) && fallback.data.length > 0) {
        return fallback.data;
      }
    } catch (_e3) {
      console.warn("Falha ao recuperar funcionários:", _e3);
    }
    return [];
  }
  return data || [];
}

export async function registrarLogOrcamentario(
  solicitacaoId: string,
  diretoriaId: string,
  acao: 'reservar' | 'estornar_reserva' | 'executar' | 'estornar_execucao',
  valor: number
) {
  if (gs.isGoogleSheetsActive()) {
    try {
      await gs.gsRegistrarLogOrcamentario({
        ano: 2027,
        centro_custo_id: diretoriaId,
        referencia_tipo: 'solicitacao',
        referencia_id: solicitacaoId,
        acao,
        valor
      });
    } catch (e) {
      console.warn("Aviso ao registrar log orçamentário no Google Sheets:", e);
    }
    return;
  }

  try {
    // 1. Achar o centro_custo da diretoria
    const { data: centros, error: centroError } = await supabase
      .from("centro_custo")
      .select("id")
      .eq("diretoria_id", diretoriaId)
      .eq("ativo", true)
      .limit(1);

    if (centroError) throw centroError;
    if (!centros || centros.length === 0) {
      console.warn(`Nenhum centro de custo ativo encontrado para a diretoria ${diretoriaId}`);
      return;
    }

    const centroCustoId = centros[0].id;
    const anoAtual = new Date().getFullYear();

    // 2. Inserir no log_orcamentario
    const { error: logError } = await supabase
      .from("log_orcamentario")
      .insert([{
        ano: 2026, // Forçando 2026 para os testes de PAC 2027 que ocorrem em 2026
        centro_custo_id: centroCustoId,
        referencia_tipo: 'solicitacao',
        referencia_id: solicitacaoId,
        acao,
        valor
      }]);

    if (logError) throw logError;
    
    console.log(`Log orçamentário registrado: ${acao} de R$ ${valor} na solicitação ${solicitacaoId}`);
  } catch (err) {
    console.error("Falha ao registrar log orçamentário:", err);
  }
}

export async function registrarLogsOrcamentariosBulk(
  logs: {
    solicitacaoId: string;
    diretoriaId: string;
    acao: 'reservar' | 'estornar_reserva' | 'executar' | 'estornar_execucao';
    valor: number;
  }[]
) {
  if (logs.length === 0) return;

  if (gs.isGoogleSheetsActive()) {
    try {
      const prepared = logs.map(l => ({
        ano: 2027,
        centro_custo_id: l.diretoriaId,
        referencia_tipo: 'solicitacao',
        referencia_id: l.solicitacaoId,
        acao: l.acao,
        valor: l.valor
      }));
      await gs.gsRegistrarLogsOrcamentariosBulk(prepared);
    } catch (e) {
      console.warn("Aviso ao registrar logs orçamentários em lote no Google Sheets:", e);
    }
    return;
  }

  try {
    const uniqueDiretoriaIds = Array.from(new Set(logs.map(log => log.diretoriaId)));

    const { data: centros, error: centroError } = await supabase
      .from("centro_custo")
      .select("id, diretoria_id")
      .in("diretoria_id", uniqueDiretoriaIds)
      .eq("ativo", true);

    if (centroError) throw centroError;

    const centroMap = new Map<string, string>();
    if (centros) {
      for (const c of centros) {
        centroMap.set(c.diretoria_id, c.id);
      }
    }

    const recordsToInsert = [];
    for (const log of logs) {
      const centroCustoId = centroMap.get(log.diretoriaId);
      if (!centroCustoId) {
        console.warn(`Nenhum centro de custo ativo encontrado para a diretoria ${log.diretoriaId} (Item: ${log.solicitacaoId})`);
        continue;
      }

      recordsToInsert.push({
        ano: 2026, // Forçando 2026 para os testes de PAC 2027 que ocorrem em 2026
        centro_custo_id: centroCustoId,
        referencia_tipo: 'solicitacao',
        referencia_id: log.solicitacaoId,
        acao: log.acao,
        valor: log.valor
      });
    }

    if (recordsToInsert.length > 0) {
      const { error: logError } = await supabase
        .from("log_orcamentario")
        .insert(recordsToInsert);

      if (logError) {
        console.warn("Aviso ao inserir log_orcamentario:", logError);
      }
    }
  } catch (err) {
    console.warn("Falha ao registrar logs orçamentários em lote:", err);
  }
}

export async function deleteLogAtividade(id: string): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    return await gs.gsDeleteLogAtividade(id);
  }

  const { error } = await supabase
    .from("logs_atividades")
    .update({ is_deleted: true })
    .eq("id", id);
  if (error) {
    console.error("Erro ao enviar log para lixeira:", error);
    throw error;
  }
  return true;
}

export async function deleteLogsAtividadeBulk(ids: string[]) {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteLogsAtividadeBulk(ids);
    return true;
  }

  const { error } = await supabase
    .from("logs_atividades")
    .update({ is_deleted: true })
    .in("id", ids);

  if (error) {
    console.error("Erro ao enviar logs para lixeira em massa:", error);
    throw error;
  }
}

export async function restoreLogAtividade(id: string): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    return await gs.gsRestoreLogAtividade(id);
  }

  const { error } = await supabase
    .from("logs_atividades")
    .update({ is_deleted: false })
    .eq("id", id);
  if (error) {
    console.error("Erro ao restaurar log:", error);
    throw error;
  }
  return true;
}

export async function restoreLogsAtividadeBulk(ids: string[]) {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsRestoreLogsAtividadeBulk(ids);
    return true;
  }

  const { error } = await supabase
    .from("logs_atividades")
    .update({ is_deleted: false })
    .in("id", ids);

  if (error) {
    console.error("Erro ao restaurar logs em massa:", error);
    throw error;
  }
}

export async function hardDeleteLogAtividade(id: string): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsHardDeleteLogsAtividadeBulk([id]);
    return true;
  }

  const { error } = await supabase
    .from("logs_atividades")
    .delete()
    .eq("id", id);
  if (error) {
    console.error("Erro ao deletar log permanentemente:", error);
    throw error;
  }
  return true;
}

export async function hardDeleteLogsAtividadeBulk(ids: string[]) {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsHardDeleteLogsAtividadeBulk(ids);
    return true;
  }

  const { error } = await supabase
    .from("logs_atividades")
    .delete()
    .in("id", ids);

  if (error) {
    console.error("Erro ao excluir logs permanentemente em massa:", error);
    throw error;
  }
}

export async function getRecordDetails(tableName: string, id: string) {
  if (!tableName || !id || gs.isGoogleSheetsActive()) return null;
  try {
    const { data, error } = await supabase
      .from(tableName)
      .select("*")
      .eq("id", id)
      .single();
      
    if (error) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export async function updateLogAtividade(id: string, updates: any): Promise<boolean> {
  const { error } = await supabase
    .from("logs_atividades")
    .update(updates)
    .eq("id", id);
  if (error) {
    console.error("Erro ao atualizar log:", error);
    throw error;
  }
  return true;
}

export async function updateLogsAtividadeBulk(ids: string[], updates: any): Promise<boolean> {
  const { error } = await supabase
    .from("logs_atividades")
    .update(updates)
    .in("id", ids);
  if (error) {
    console.error("Erro ao atualizar logs em massa:", error);
    throw error;
  }
  return true;
}

// --------------------------------------------------------------------------------
// LOGS ORÇAMENTÁRIOS (Admin CRUD)
// --------------------------------------------------------------------------------

export async function getLogsOrcamentarios(): Promise<any[]> {
  if (gs.isGoogleSheetsActive()) {
    try {
      return (await gs.gsGetLogsOrcamentarios()) || [];
    } catch {
      return [];
    }
  }

  try {
    const { data, error } = await supabase
      .from("log_orcamentario")
      .select(`
        *,
        centro_custo:centro_custo_id(codigo, nome, diretoria_id)
      `)
      .order("created_at", { ascending: false });

    if (error) {
      console.warn("Erro ao buscar logs orçamentários:", error);
      return [];
    }
    return data || [];
  } catch {
    return [];
  }
}

export async function deleteLogOrcamentario(id: string): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteLogsOrcamentarioBulk([id]);
    return true;
  }

  const { error } = await supabase
    .from("log_orcamentario")
    .delete()
    .eq("id", id);
  if (error) {
    console.error("Erro ao deletar log orçamentário:", error);
    throw error;
  }
  return true;
}

export async function deleteLogsOrcamentarioBulk(ids: string[]): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteLogsOrcamentarioBulk(ids);
    return true;
  }

  const { error } = await supabase
    .from("log_orcamentario")
    .delete()
    .in("id", ids);
  if (error) {
    console.error("Erro ao deletar logs orçamentários em massa:", error);
    throw error;
  }
  return true;
}

export async function updateLogOrcamentario(id: string, updates: any): Promise<boolean> {
  const { error } = await supabase
  .from("log_orcamentario")
  .update(updates)
  .eq("id", id);
  if (error) {
    console.error("Erro ao atualizar log orçamentário:", error);
    throw error;
  }
  return true;
}

// --------------------------------------------------------------------------------
// RESTRIÇÕES DE ATIVIDADES (Admin & Motor de Permissões)
// --------------------------------------------------------------------------------

export async function getRestricoesAtividades(
  periodoId?: string
): Promise<RestricaoAtividade[]> {
  if (gs.isGoogleSheetsActive()) {
    const rows = await gs.gsGetRestricoesAtividades();
    let list = rows || [];
    if (periodoId) {
      list = list.filter((r: any) => String(r.periodo_id) === String(periodoId));
    }
    return list.map((r: any) => ({
      id: r.id,
      periodo_id: r.periodo_id,
      escopo_tipo: r.escopo_tipo || r.escopo,
      diretoria_id: r.diretoria_id,
      gerencia_id: r.gerencia_id,
      perfil: r.perfil,
      modulo: r.modulo,
      atividade: r.atividade,
      status: r.status,
      ativo: r.ativo !== false && r.ativo !== "false",
      observacao: r.observacao || r.mensagem || "",
      criado_por: r.criado_por || r.bloqueado_por || "",
      created_at: r.created_at,
      updated_at: r.updated_at,
      periodo_nome: r.periodo_nome || "",
      diretoria_sigla: r.diretoria_sigla || "",
      gerencia_sigla: r.gerencia_sigla || "",
    }));
  }

  let query = supabase
    .from("restricoes_atividades")
    .select(`
      *,
      periodos:periodo_id(nome),
      diretorias:diretoria_id(sigla),
      gerencias:gerencia_id(sigla)
    `)
    .order("created_at", { ascending: false });

  if (periodoId) {
    query = query.eq("periodo_id", periodoId);
  }

  const { data, error } = await query;

  if (error) {
    console.error("Erro ao buscar restrições de atividades:", error);
    throw error;
  }

  return (data || []).map((r: any) => ({
    id: r.id,
    periodo_id: r.periodo_id,
    escopo_tipo: r.escopo_tipo,
    diretoria_id: r.diretoria_id,
    gerencia_id: r.gerencia_id,
    perfil: r.perfil,
    modulo: r.modulo,
    atividade: r.atividade,
    status: r.status,
    ativo: r.ativo,
    observacao: r.observacao,
    criado_por: r.criado_por,
    created_at: r.created_at,
    updated_at: r.updated_at,
    periodo_nome: r.periodos?.nome || "",
    diretoria_sigla: r.diretorias?.sigla || "",
    gerencia_sigla: r.gerencias?.sigla || "",
  }));
}

export async function createRestricaoAtividade(
  payload: Omit<RestricaoAtividade, "id" | "created_at" | "updated_at" | "periodo_nome" | "diretoria_sigla" | "gerencia_sigla">
): Promise<RestricaoAtividade> {
  const insertPayload = {
    periodo_id: payload.periodo_id,
    escopo_tipo: payload.escopo_tipo,
    diretoria_id: payload.diretoria_id || null,
    gerencia_id: payload.gerencia_id || null,
    perfil: payload.perfil || null,
    modulo: payload.modulo,
    atividade: payload.atividade,
    status: payload.status,
    ativo: payload.ativo !== undefined ? payload.ativo : true,
    observacao: payload.observacao || null,
    criado_por: payload.criado_por || null,
  };

  if (gs.isGoogleSheetsActive()) {
    const res = await gs.gsCreateRestricaoAtividade(insertPayload);
    const newId = (res as any)?.data?.id || (res as any)?.id || ("res-" + Date.now());
    await registrarLogAtividade("CRIAR", "restricoes_atividades", newId, insertPayload);
    return {
      id: newId,
      ...insertPayload,
      periodo_nome: "",
      diretoria_sigla: "",
      gerencia_sigla: "",
    } as RestricaoAtividade;
  }

  const { data, error } = await supabase
    .from("restricoes_atividades")
    .insert([insertPayload])
    .select(`
      *,
      periodos:periodo_id(nome),
      diretorias:diretoria_id(sigla),
      gerencias:gerencia_id(sigla)
    `)
    .single();

  if (error) {
    console.error("Erro ao criar restrição de atividade:", error);
    throw error;
  }

  await registrarLogAtividade("CRIAR", "restricoes_atividades", data.id, {
    modulo: data.modulo,
    atividade: data.atividade,
    status: data.status,
    escopo_tipo: data.escopo_tipo,
    diretoria_sigla: data.diretorias?.sigla,
    gerencia_sigla: data.gerencias?.sigla,
    periodo_nome: data.periodos?.nome,
    observacao: data.observacao,
  });

  return {
    ...data,
    periodo_nome: data.periodos?.nome || "",
    diretoria_sigla: data.diretorias?.sigla || "",
    gerencia_sigla: data.gerencias?.sigla || "",
  };
}

export async function createRestricoesAtividadesBulk(
  items: Array<Omit<RestricaoAtividade, "id" | "created_at" | "updated_at" | "periodo_nome" | "diretoria_sigla" | "gerencia_sigla">>
): Promise<boolean> {
  if (!items || items.length === 0) return true;

  const insertPayloads = items.map((payload) => ({
    periodo_id: payload.periodo_id,
    escopo_tipo: payload.escopo_tipo,
    diretoria_id: payload.diretoria_id || null,
    gerencia_id: payload.gerencia_id || null,
    perfil: payload.perfil || null,
    modulo: payload.modulo,
    atividade: payload.atividade,
    status: payload.status,
    ativo: payload.ativo !== undefined ? payload.ativo : true,
    observacao: payload.observacao || null,
    criado_por: payload.criado_por || null,
  }));

  if (gs.isGoogleSheetsActive()) {
    await gs.gsCreateRestricoesAtividadesBulk(insertPayloads);
    return true;
  }

  const { error } = await supabase
    .from("restricoes_atividades")
    .insert(insertPayloads);

  if (error) {
    console.error("Erro ao criar restrições em lote:", error);
    throw error;
  }

  return true;
}

export async function updateRestricaoAtividade(
  id: string,
  updates: Partial<RestricaoAtividade>
): Promise<RestricaoAtividade> {
  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (updates.periodo_id !== undefined) updatePayload.periodo_id = updates.periodo_id;
  if (updates.escopo_tipo !== undefined) updatePayload.escopo_tipo = updates.escopo_tipo;
  if (updates.diretoria_id !== undefined) updatePayload.diretoria_id = updates.diretoria_id || null;
  if (updates.gerencia_id !== undefined) updatePayload.gerencia_id = updates.gerencia_id || null;
  if (updates.perfil !== undefined) updatePayload.perfil = updates.perfil || null;
  if (updates.modulo !== undefined) updatePayload.modulo = updates.modulo;
  if (updates.atividade !== undefined) updatePayload.atividade = updates.atividade;
  if (updates.status !== undefined) updatePayload.status = updates.status;
  if (updates.ativo !== undefined) updatePayload.ativo = updates.ativo;
  if (updates.observacao !== undefined) updatePayload.observacao = updates.observacao || null;

  if (gs.isGoogleSheetsActive()) {
    await gs.gsUpdateRestricaoAtividade(id, updatePayload);
    await registrarLogAtividade("EDITAR", "restricoes_atividades", id, updatePayload);
    return {
      id,
      ...updates,
      periodo_nome: updates.periodo_nome || "",
      diretoria_sigla: updates.diretoria_sigla || "",
      gerencia_sigla: updates.gerencia_sigla || "",
    } as RestricaoAtividade;
  }

  const { data, error } = await supabase
    .from("restricoes_atividades")
    .update(updatePayload)
    .eq("id", id)
    .select(`
      *,
      periodos:periodo_id(nome),
      diretorias:diretoria_id(sigla),
      gerencias:gerencia_id(sigla)
    `)
    .single();

  if (error) {
    console.error("Erro ao atualizar restrição de atividade:", error);
    throw error;
  }

  await registrarLogAtividade("EDITAR", "restricoes_atividades", id, {
    modulo: data.modulo,
    atividade: data.atividade,
    status: data.status,
    ativo: data.ativo,
    escopo_tipo: data.escopo_tipo,
    diretoria_sigla: data.diretorias?.sigla,
    gerencia_sigla: data.gerencias?.sigla,
    periodo_nome: data.periodos?.nome,
    observacao: data.observacao,
  });

  return {
    ...data,
    periodo_nome: data.periodos?.nome || "",
    diretoria_sigla: data.diretorias?.sigla || "",
    gerencia_sigla: data.gerencias?.sigla || "",
  };
}

export async function toggleRestricaoAtividade(
  id: string,
  ativo: boolean
): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsToggleRestricaoAtividade(id, String(ativo));
    await registrarLogAtividade(
      ativo ? "ATIVAR" : "DESATIVAR",
      "restricoes_atividades",
      id,
      { ativo }
    );
    return true;
  }

  const { data, error } = await supabase
    .from("restricoes_atividades")
    .update({ ativo, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select(`*, periodos:periodo_id(nome)`)
    .single();

  if (error) {
    console.error("Erro ao alternar status da restrição:", error);
    throw error;
  }

  await registrarLogAtividade(
    ativo ? "ATIVAR" : "DESATIVAR",
    "restricoes_atividades",
    id,
    {
      ativo,
      modulo: data.modulo,
      atividade: data.atividade,
      status: data.status,
      periodo_nome: data.periodos?.nome,
    }
  );

  return true;
}

export async function deleteRestricaoAtividade(id: string): Promise<boolean> {
  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteRestricaoAtividade(id);
    await registrarLogAtividade("EXCLUIR", "restricoes_atividades", id);
    return true;
  }

  const { data } = await supabase
    .from("restricoes_atividades")
    .select(`*, periodos:periodo_id(nome)`)
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase
    .from("restricoes_atividades")
    .delete()
    .eq("id", id);

  if (error) {
    console.error("Erro ao excluir restrição:", error);
    throw error;
  }

  if (data) {
    await registrarLogAtividade("EXCLUIR", "restricoes_atividades", id, {
      modulo: data.modulo,
      atividade: data.atividade,
      status: data.status,
      periodo_nome: data.periodos?.nome,
    });
  }

  return true;
}

export async function deleteRestricoesAtividadesBulk(ids: string[]): Promise<boolean> {
  if (!ids || ids.length === 0) return true;

  if (gs.isGoogleSheetsActive()) {
    await gs.gsDeleteRestricoesAtividadesBulk(ids);
    try {
      await registrarLogAtividadeBulk("EXCLUIR", "restricoes_atividades", ids, { total: ids.length });
    } catch (logErr) {
      console.warn("Aviso ao registrar log de exclusão em massa de restrições:", logErr);
    }
    return true;
  }

  const { error } = await supabase
    .from("restricoes_atividades")
    .delete()
    .in("id", ids);

  if (error) {
    console.error("Erro ao excluir restrições em massa:", error);
    throw error;
  }

  try {
    await registrarLogAtividadeBulk("EXCLUIR", "restricoes_atividades", ids, { total: ids.length });
  } catch (logErr) {
    console.warn("Aviso ao registrar log de exclusão em massa de restrições:", logErr);
  }

  return true;
}

export async function upsertPerfilRestricao(params: {
  periodo_id: string;
  perfil: "gerencia" | "diretoria" | "compras";
  modulo: ModuloTipo;
  atividade: AtividadeTipo | string;
  bloqueado: boolean;
  observacao?: string;
}): Promise<RestricaoAtividade> {
  if (gs.isGoogleSheetsActive()) {
    const list = await getRestricoesAtividades(params.periodo_id);
    const existing = list.find(r => 
      String(r.periodo_id) === String(params.periodo_id) &&
      r.escopo_tipo === "perfil" &&
      r.perfil === params.perfil &&
      r.modulo === params.modulo &&
      r.atividade === params.atividade
    );

    if (existing) {
      return updateRestricaoAtividade(existing.id, {
        ativo: params.bloqueado,
        status: "bloqueado",
        observacao: params.observacao || null,
      });
    } else {
      return createRestricaoAtividade({
        periodo_id: params.periodo_id,
        escopo_tipo: "perfil",
        perfil: params.perfil,
        modulo: params.modulo,
        atividade: params.atividade,
        status: "bloqueado",
        ativo: params.bloqueado,
        observacao: params.observacao || null,
      });
    }
  }

  const { data: existing } = await supabase
    .from("restricoes_atividades")
    .select(`*, periodos:periodo_id(nome)`)
    .eq("periodo_id", params.periodo_id)
    .eq("escopo_tipo", "perfil")
    .eq("perfil", params.perfil)
    .eq("modulo", params.modulo)
    .eq("atividade", params.atividade)
    .maybeSingle();

  if (existing) {
    return updateRestricaoAtividade(existing.id, {
      ativo: params.bloqueado,
      status: "bloqueado",
      observacao: params.observacao || null,
    });
  } else {
    return createRestricaoAtividade({
      periodo_id: params.periodo_id,
      escopo_tipo: "perfil",
      perfil: params.perfil,
      modulo: params.modulo,
      atividade: params.atividade,
      status: "bloqueado",
      ativo: params.bloqueado,
      observacao: params.observacao || null,
    });
  }
}

export async function upsertMultiplosEscoposRestricao(params: {
  periodo_id: string;
  escopo_tipo: "gerencia" | "diretoria" | "perfil";
  perfil?: "gerencia" | "diretoria" | "compras";
  target_ids?: string[];
  modulo: ModuloTipo;
  atividade: AtividadeTipo | string;
  bloqueado: boolean;
  observacao?: string;
}): Promise<boolean> {
  // Se for perfil ou sem target_ids específicos
  if (params.escopo_tipo === "perfil" || !params.target_ids || params.target_ids.length === 0) {
    if (params.perfil) {
      await upsertPerfilRestricao({
        periodo_id: params.periodo_id,
        perfil: params.perfil,
        modulo: params.modulo,
        atividade: params.atividade,
        bloqueado: params.bloqueado,
        observacao: params.observacao,
      });
    }
    return true;
  }

  if (gs.isGoogleSheetsActive()) {
    const list = await getRestricoesAtividades(params.periodo_id);

    if (params.escopo_tipo === "gerencia") {
      await Promise.all(
        params.target_ids.map(async (gerencia_id) => {
          const existing = list.find(r => 
            String(r.periodo_id) === String(params.periodo_id) &&
            r.escopo_tipo === "gerencia" &&
            String(r.gerencia_id) === String(gerencia_id) &&
            r.modulo === params.modulo &&
            r.atividade === params.atividade
          );

          if (existing) {
            await updateRestricaoAtividade(existing.id, {
              ativo: params.bloqueado,
              status: "bloqueado",
              observacao: params.observacao || null,
            });
          } else {
            await createRestricaoAtividade({
              periodo_id: params.periodo_id,
              escopo_tipo: "gerencia",
              gerencia_id,
              modulo: params.modulo,
              atividade: params.atividade,
              status: "bloqueado",
              ativo: params.bloqueado,
              observacao: params.observacao || null,
            });
          }
        })
      );
    }

    if (params.escopo_tipo === "diretoria") {
      await Promise.all(
        params.target_ids.map(async (diretoria_id) => {
          const existing = list.find(r => 
            String(r.periodo_id) === String(params.periodo_id) &&
            r.escopo_tipo === "diretoria" &&
            String(r.diretoria_id) === String(diretoria_id) &&
            r.modulo === params.modulo &&
            r.atividade === params.atividade
          );

          if (existing) {
            await updateRestricaoAtividade(existing.id, {
              ativo: params.bloqueado,
              status: "bloqueado",
              observacao: params.observacao || null,
            });
          } else {
            await createRestricaoAtividade({
              periodo_id: params.periodo_id,
              escopo_tipo: "diretoria",
              diretoria_id,
              perfil: "diretoria",
              modulo: params.modulo,
              atividade: params.atividade,
              status: "bloqueado",
              ativo: params.bloqueado,
              observacao: params.observacao || null,
            });
          }
        })
      );
    }

    return true;
  }

  // Se forem passados IDs específicos de gerência
  if (params.escopo_tipo === "gerencia") {
    await Promise.all(
      params.target_ids.map(async (gerencia_id) => {
        const { data: existing } = await supabase
          .from("restricoes_atividades")
          .select("id")
          .eq("periodo_id", params.periodo_id)
          .eq("escopo_tipo", "gerencia")
          .eq("gerencia_id", gerencia_id)
          .eq("modulo", params.modulo)
          .eq("atividade", params.atividade)
          .maybeSingle();

        if (existing) {
          await updateRestricaoAtividade(existing.id, {
            ativo: params.bloqueado,
            status: "bloqueado",
            observacao: params.observacao || null,
          });
        } else {
          await createRestricaoAtividade({
            periodo_id: params.periodo_id,
            escopo_tipo: "gerencia",
            gerencia_id,
            modulo: params.modulo,
            atividade: params.atividade,
            status: "bloqueado",
            ativo: params.bloqueado,
            observacao: params.observacao || null,
          });
        }
      })
    );
  }

  // Se forem passados IDs específicos de diretoria
  if (params.escopo_tipo === "diretoria") {
    await Promise.all(
      params.target_ids.map(async (diretoria_id) => {
        const { data: existing } = await supabase
          .from("restricoes_atividades")
          .select("id")
          .eq("periodo_id", params.periodo_id)
          .eq("escopo_tipo", "diretoria")
          .eq("diretoria_id", diretoria_id)
          .eq("modulo", params.modulo)
          .eq("atividade", params.atividade)
          .maybeSingle();

        if (existing) {
          await updateRestricaoAtividade(existing.id, {
            ativo: params.bloqueado,
            status: "bloqueado",
            observacao: params.observacao || null,
          });
        } else {
          await createRestricaoAtividade({
            periodo_id: params.periodo_id,
            escopo_tipo: "diretoria",
            diretoria_id,
            perfil: "diretoria",
            modulo: params.modulo,
            atividade: params.atividade,
            status: "bloqueado",
            ativo: params.bloqueado,
            observacao: params.observacao || null,
          });
        }
      })
    );
  }

  return true;
}

/**
 * Avalia permissão de uma atividade de acordo com a hierarquia de regras com
 * isolamento total entre Gerência e Diretoria:
 *
 * Se Perfil = Gerência:
 *   1. Regra específica da Gerência (por ID)
 *   2. Regra da Diretoria aplicável a Gerências
 *   3. Regra de Ação Individual da Gerência
 *   4. Regra de Módulo da Gerência
 *   5. Regra Geral da Gerência ("Restringir toda a Gerência")
 *   6. Regra Global (Todos os Setores)
 *   7. Padrão: Liberado
 *
 * Se Perfil = Diretoria:
 *   1. Regra específica da Diretoria (por ID)
 *   2. Regra de Ação Individual da Diretoria (Aprovar, Reprovar, Devolver, etc.)
 *   3. Regra de Módulo da Diretoria (Aprovação / Plano Próprio)
 *   4. Regra Geral da Diretoria ("Restringir toda a Diretoria")
 *   5. Regra Global (Todos os Setores)
 *   6. Padrão: Liberado
 *
 * Nenhuma restrição de Gerência afeta Diretoria e vice-versa.
 */
export function evaluateActivityPermission(
  rules: RestricaoAtividade[],
  context: ActivityPermissionContext
): PermissionCheckResult {
  if (!rules || rules.length === 0) {
    return { blocked: false };
  }

  const activeRules = rules.filter((r) => {
    if (!r.ativo) return false;
    if (context.periodoId && r.periodo_id && r.periodo_id !== context.periodoId) {
      return false;
    }
    return true;
  });

  const matchesActivity = (r: RestricaoAtividade) => {
    const modMatch = r.modulo === "todos" || r.modulo === context.modulo;
    const actMatch = r.atividade === "todas" || r.atividade === context.atividade;
    return modMatch && actMatch;
  };

  // --------------------------------------------------------------------------
  // PERFIL: GERÊNCIA
  // --------------------------------------------------------------------------
  if (context.perfil === "gerencia") {
    // 1. Regra específica da Gerência (por ID)
    if (context.gerenciaId) {
      // 1.1 Específica por atividade
      const gerenciaExact = activeRules.find(
        (r) =>
          r.escopo_tipo === "gerencia" &&
          r.gerencia_id === context.gerenciaId &&
          (r.modulo === context.modulo || r.modulo === "todos") &&
          r.atividade === context.atividade
      );
      if (gerenciaExact) {
        return {
          blocked: gerenciaExact.status === "bloqueado",
          reason:
            gerenciaExact.observacao ||
            "Esta atividade está temporariamente bloqueada pelo administrador para a sua gerência no período atual.",
          matchedRule: gerenciaExact,
        };
      }

      // 1.2 Geral da gerência
      const gerenciaGeneral = activeRules.find(
        (r) =>
          r.escopo_tipo === "gerencia" &&
          r.gerencia_id === context.gerenciaId &&
          matchesActivity(r)
      );
      if (gerenciaGeneral) {
        return {
          blocked: gerenciaGeneral.status === "bloqueado",
          reason:
            gerenciaGeneral.observacao ||
            "Esta atividade está temporariamente bloqueada pelo administrador para a sua gerência no período atual.",
          matchedRule: gerenciaGeneral,
        };
      }
    }

    // 2. Regra da Diretoria aplicável às gerências
    if (context.diretoriaId) {
      const diretoriaRule = activeRules.find(
        (r) =>
          r.escopo_tipo === "diretoria" &&
          r.diretoria_id === context.diretoriaId &&
          (r.perfil === "gerencia" || r.perfil === "todos" || !r.perfil) &&
          matchesActivity(r)
      );
      if (diretoriaRule) {
        return {
          blocked: diretoriaRule.status === "bloqueado",
          reason:
            diretoriaRule.observacao ||
            "Esta atividade está temporariamente bloqueada pelo administrador para as gerências desta diretoria no período atual.",
          matchedRule: diretoriaRule,
        };
      }
    }

    // 3. Regras do Perfil GERÊNCIA
    // 3.1 Ação individual do perfil Gerência (ex: Enviar, Adicionar, Devolver, etc.)
    const perfilGerenciaExact = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "gerencia" &&
        (r.modulo === context.modulo || r.modulo === "todos") &&
        r.atividade === context.atividade
    );
    if (perfilGerenciaExact) {
      return {
        blocked: perfilGerenciaExact.status === "bloqueado",
        reason:
          perfilGerenciaExact.observacao ||
          "Esta atividade está temporariamente bloqueada pelo administrador para as gerências no período atual.",
        matchedRule: perfilGerenciaExact,
      };
    }

    // 3.2 Módulo do perfil Gerência (ex: Aquisição, Serviços)
    const perfilGerenciaModulo = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "gerencia" &&
        r.modulo === context.modulo &&
        r.atividade === "todas"
    );
    if (perfilGerenciaModulo) {
      return {
        blocked: perfilGerenciaModulo.status === "bloqueado",
        reason:
          perfilGerenciaModulo.observacao ||
          "Este módulo está temporariamente bloqueado pelo administrador para as gerências no período atual.",
        matchedRule: perfilGerenciaModulo,
      };
    }

    // 3.3 Geral do perfil Gerência ("Restringir toda a Gerência")
    const perfilGerenciaAll = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "gerencia" &&
        r.modulo === "todos" &&
        r.atividade === "todas"
    );
    if (perfilGerenciaAll) {
      return {
        blocked: perfilGerenciaAll.status === "bloqueado",
        reason:
          perfilGerenciaAll.observacao ||
          "Todas as atividades de gerência estão temporariamente bloqueadas pelo administrador para o período atual.",
        matchedRule: perfilGerenciaAll,
      };
    }
  }

  // --------------------------------------------------------------------------
  // PERFIL: DIRETORIA
  // --------------------------------------------------------------------------
  if (context.perfil === "diretoria") {
    // 1. Regra específica da Diretoria (por ID)
    if (context.diretoriaId) {
      const diretoriaExact = activeRules.find(
        (r) =>
          r.escopo_tipo === "diretoria" &&
          r.diretoria_id === context.diretoriaId &&
          (r.perfil === "diretoria" || r.perfil === "todos" || !r.perfil) &&
          matchesActivity(r)
      );
      if (diretoriaExact) {
        return {
          blocked: diretoriaExact.status === "bloqueado",
          reason:
            diretoriaExact.observacao ||
            "Esta atividade está temporariamente bloqueada pelo administrador para a sua diretoria no período atual.",
          matchedRule: diretoriaExact,
        };
      }
    }

    // 2. Regras do Perfil DIRETORIA
    // 2.1 Ação individual do perfil Diretoria (ex: Aprovar, Reprovar, Devolver, Enviar para Compras)
    const perfilDiretoriaExact = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "diretoria" &&
        (r.modulo === context.modulo || r.modulo === "todos" || r.modulo === "aprovacao") &&
        r.atividade === context.atividade
    );
    if (perfilDiretoriaExact) {
      return {
        blocked: perfilDiretoriaExact.status === "bloqueado",
        reason:
          perfilDiretoriaExact.observacao ||
          "Esta atividade de diretoria está temporariamente bloqueada pelo administrador para o período atual.",
        matchedRule: perfilDiretoriaExact,
      };
    }

    // 2.2 Módulo do perfil Diretoria (ex: Aprovação)
    const perfilDiretoriaModulo = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "diretoria" &&
        (r.modulo === context.modulo || r.modulo === "aprovacao") &&
        r.atividade === "todas"
    );
    if (perfilDiretoriaModulo) {
      return {
        blocked: perfilDiretoriaModulo.status === "bloqueado",
        reason:
          perfilDiretoriaModulo.observacao ||
          "Este módulo está temporariamente bloqueado pelo administrador para a diretoria no período atual.",
        matchedRule: perfilDiretoriaModulo,
      };
    }

    // 2.3 Geral do perfil Diretoria ("Restringir toda a Diretoria")
    const perfilDiretoriaAll = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "diretoria" &&
        (r.modulo === "todos" || r.modulo === "aprovacao") &&
        r.atividade === "todas"
    );
    if (perfilDiretoriaAll) {
      return {
        blocked: perfilDiretoriaAll.status === "bloqueado",
        reason:
          perfilDiretoriaAll.observacao ||
          "Todas as atividades de aprovação da diretoria estão temporariamente bloqueadas pelo administrador para o período atual.",
        matchedRule: perfilDiretoriaAll,
      };
    }
  }

  // --------------------------------------------------------------------------
  // PERFIL: COMPRAS
  // --------------------------------------------------------------------------
  if (context.perfil === "compras") {
    const perfilComprasExact = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "compras" &&
        (r.modulo === context.modulo || r.modulo === "todos" || r.modulo === "compras") &&
        r.atividade === context.atividade
    );
    if (perfilComprasExact) {
      return {
        blocked: perfilComprasExact.status === "bloqueado",
        reason:
          perfilComprasExact.observacao ||
          "Esta atividade de compras está temporariamente bloqueada pelo administrador para o período atual.",
        matchedRule: perfilComprasExact,
      };
    }

    const perfilComprasAll = activeRules.find(
      (r) =>
        r.escopo_tipo === "perfil" &&
        r.perfil === "compras" &&
        (r.modulo === "todos" || r.modulo === "compras") &&
        r.atividade === "todas"
    );
    if (perfilComprasAll) {
      return {
        blocked: perfilComprasAll.status === "bloqueado",
        reason:
          perfilComprasAll.observacao ||
          "Todas as atividades de compras estão temporariamente bloqueadas pelo administrador para o período atual.",
        matchedRule: perfilComprasAll,
      };
    }
  }

  // --------------------------------------------------------------------------
  // REGRA GLOBAL (Todos os Setores / Todos os Perfis)
  // --------------------------------------------------------------------------
  const globalExact = activeRules.find(
    (r) =>
      r.escopo_tipo === "todos" &&
      (r.modulo === context.modulo || r.modulo === "todos") &&
      r.atividade === context.atividade
  );
  if (globalExact) {
    return {
      blocked: globalExact.status === "bloqueado",
      reason:
        globalExact.observacao ||
        "Esta atividade está temporariamente bloqueada pelo administrador para o período atual.",
      matchedRule: globalExact,
    };
  }

  const globalAll = activeRules.find(
    (r) =>
      r.escopo_tipo === "todos" &&
      (r.modulo === "todos" || r.modulo === context.modulo) &&
      r.atividade === "todas"
  );
  if (globalAll) {
    return {
      blocked: globalAll.status === "bloqueado",
      reason:
        globalAll.observacao ||
        "Esta atividade está temporariamente bloqueada pelo administrador para o período atual.",
      matchedRule: globalAll,
    };
  }

  // Padrão: Liberado
  return { blocked: false };
}

/**
 * Assegura que uma atividade está liberada antes de executar mutação na camada de serviço.
 * Lança erro humanizado se estiver bloqueada.
 */
export async function assertActivityAllowed(
  context: ActivityPermissionContext
): Promise<void> {
  try {
    let periodoId = context.periodoId;
    if (!periodoId) {
      const periodosAtivos = await getPeriodosAtivos();
      if (periodosAtivos && periodosAtivos[0]) {
        periodoId = (periodosAtivos[0] as any).id;
      }
    }

    if (!periodoId) return; // Sem período, não aplica restrição

    const rules = await getRestricoesAtividades(periodoId);
    const result = evaluateActivityPermission(rules, {
      ...context,
      periodoId,
    });

    if (result.blocked) {
      throw new Error(
        result.reason ||
          "Ação bloqueada: Esta atividade está temporariamente bloqueada pelo administrador para o período atual."
      );
    }
  } catch (err: any) {
    if (err.message && err.message.includes("Ação bloqueada")) {
      throw err;
    }
    // Não interrompe em caso de erro desconhecido de consulta para evitar parada acidental
    console.warn("Aviso ao checar restrições de atividade:", err);
  }
}

export async function transferirSolicitacoesParaGerenciaBulk(
  ids: string[],
  targetGerenciaId: string,
  targetDiretoriaId?: string,
  origemSigla?: string,
  novoStatus: SolicitacaoStatus = "rascunho",
  skipLog: boolean = false,
  origemTipo: TransferOriginType = "diretoria"
): Promise<void> {
  if (ids.length === 0) return;

  let finalTargetDirId = targetDiretoriaId || "";
  let finalTargetGerId = targetGerenciaId || "";
  let resolvedSourceDirId = "";
  let gerencias: Record<string, unknown>[] = [];

  try {
    const [gers, todasDiretorias] = await Promise.all([
      getTodasGerencias(),
      getDiretorias(),
    ]);
    gerencias = gers || [];

    if (origemSigla) {
      const origemDirObj = (todasDiretorias || []).find(
        (d: any) => String(d.sigla || "").toUpperCase() === String(origemSigla).trim().toUpperCase()
      );
      if (origemDirObj?.id) {
        resolvedSourceDirId = String(origemDirObj.id);
      } else {
        const origemGerObj = (gerencias || []).find(
          (g: any) => String(g.sigla || "").toUpperCase() === String(origemSigla).trim().toUpperCase()
        );
        if (origemGerObj?.diretoria_id) {
          resolvedSourceDirId = String(origemGerObj.diretoria_id);
        }
      }
    }

    // Se NÃO foi informada a diretoria de destino explicitamente, tenta inferir pela gerência/sigla
    if (!finalTargetDirId) {
      const dirMatched = (todasDiretorias || []).find((d: any) =>
        String(d.id) === String(finalTargetGerId) ||
        String(d.sigla).toUpperCase() === String(finalTargetGerId).toUpperCase()
      );

      if (dirMatched) {
        finalTargetDirId = String(dirMatched.id);
      } else {
        const targetGer = (gerencias || []).find((g: any) => String(g.id) === String(finalTargetGerId));
        if (targetGer?.diretoria_id) {
          finalTargetDirId = String(targetGer.diretoria_id);
        }
      }
    }

    // Com a diretoria de destino garantida, certificar que a gerência pertence a essa diretoria
    if (finalTargetDirId) {
      const gersDaDir = (gerencias || []).filter((g: any) => String(g.diretoria_id) === String(finalTargetDirId));
      const targetDirObj = (todasDiretorias || []).find((d: any) => String(d.id) === String(finalTargetDirId));
      const gerPertence = gersDaDir.some((g: any) => String(g.id) === String(finalTargetGerId));

      if (!gerPertence) {
        const gerPrincipal = gersDaDir.find((g: any) =>
          (targetDirObj?.sigla && String(g.sigla).toUpperCase() === String(targetDirObj.sigla).toUpperCase()) ||
          String(g.nome).toLowerCase().includes("diretoria") ||
          String(g.nome).toLowerCase().includes("presidência") ||
          String(g.sigla).toUpperCase().includes("PRG")
        ) || gersDaDir[0];

        if (gerPrincipal?.id) {
          finalTargetGerId = String(gerPrincipal.id);
        }
      }
    }
  } catch (e) {
    console.warn("Não foi possível inferir diretoria_id da gerência:", e);
  }

  const tagOrigem = origemSigla ? buildTransferOriginTag({ tipo: origemTipo, sigla: origemSigla }) : "";

  if (gs.isGoogleSheetsActive()) {
    const targetGer = (gerencias || []).find((g: any) => String(g.id) === String(finalTargetGerId));
    const targetDirId = finalTargetDirId || String(targetGer?.diretoria_id || "");
    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (novoStatus && novoStatus !== "rascunho") {
      const bulkItems = ids.map((id: string) => ({
        id,
        gerencia_id: finalTargetGerId,
        diretoria_id: targetDirId,
        status: novoStatus,
        tipo_origem: "TRANSFERIDO",
        ...(resolvedSourceDirId ? { diretoria_origem_id: resolvedSourceDirId } : {}),
        ...(targetDirId ? { diretoria_destino_id: targetDirId } : {}),
        ...(tagOrigem ? { observacao: tagOrigem } : {}),
        updated_at: now,
      }));
      ops.push(gs.gsUpdateSolicitacoesBulkData(bulkItems));
    } else {
      ops.push(gs.gsTransferirSolicitacoesParaGerenciaBulk(ids, finalTargetGerId, targetDirId));
      const obsItems = ids.map((id: string) => ({
        id,
        tipo_origem: "TRANSFERIDO",
        ...(resolvedSourceDirId ? { diretoria_origem_id: resolvedSourceDirId } : {}),
        ...(targetDirId ? { diretoria_destino_id: targetDirId } : {}),
        ...(tagOrigem ? { observacao: tagOrigem } : {}),
        updated_at: now,
      }));
      ops.push(gs.gsUpdateSolicitacoesBulkData(obsItems));
    }

    if (!skipLog) {
      ops.push(
        registrarLogAtividadeBulk("TRANSFERIR", "solicitacoes", ids, {
          acao: "transferir_para_gerencia_bulk",
          gerencia_destino_id: finalTargetGerId,
          diretoria_destino_id: targetDirId,
          origem_tipo: origemTipo,
          origem_sigla: origemSigla,
          status: novoStatus,
        })
      );
    }

    await Promise.all(ops);
    return;
  }

  const updateData: any = {
    status: novoStatus,
    gerencia_id: finalTargetGerId,
    tipo_origem: "TRANSFERIDO",
    updated_at: new Date().toISOString(),
  };
  if (resolvedSourceDirId) {
    updateData.diretoria_origem_id = resolvedSourceDirId;
  }
  if (novoStatus === "aprovado") {
    updateData.aprovado_em = new Date().toISOString();
  }
  if (finalTargetDirId) {
    updateData.diretoria_id = finalTargetDirId;
    updateData.diretoria_destino_id = finalTargetDirId;
  }

  const updateRowSafe = async (rowId: string, payloadObj: Record<string, any>) => {
    const { error } = await supabase.from("solicitacoes").update(payloadObj).eq("id", rowId);
    if (error && isMissingOriginColumnError(error)) {
      const retry = await supabase.from("solicitacoes").update(stripOriginColumns(payloadObj)).eq("id", rowId);
      if (retry.error) throw retry.error;
    } else if (error) {
      throw error;
    }
  };

  if (tagOrigem) {
    const { data: currentRows } = await supabase
      .from("solicitacoes")
      .select("id, observacao, diretoria_id")
      .in("id", ids);

    if (currentRows && currentRows.length > 0) {
      for (const row of currentRows) {
        const novaObs = mergeTransferOriginIntoObservacao(row.observacao, tagOrigem);
        await updateRowSafe(row.id, {
          ...updateData,
          diretoria_origem_id: updateData.diretoria_origem_id || row.diretoria_id || null,
          observacao: novaObs,
        });
      }
    } else {
      const { error } = await supabase
        .from("solicitacoes")
        .update(updateData)
        .in("id", ids);
      if (error && isMissingOriginColumnError(error)) {
        await supabase.from("solicitacoes").update(stripOriginColumns(updateData)).in("id", ids);
      }
    }
  } else {
    let { error } = await supabase
      .from("solicitacoes")
      .update(updateData)
      .in("id", ids);

    if (error && isMissingOriginColumnError(error)) {
      const retry = await supabase
        .from("solicitacoes")
        .update(stripOriginColumns(updateData))
        .in("id", ids);
      error = retry.error;
    }

    if (error) {
      console.error("Erro ao transferir solicitacoes em massa:", error);
      throw error;
    }
  }

  if (!skipLog) {
    await registrarLogAtividadeBulk("TRANSFERIR", "solicitacoes", ids, {
      acao: "transferir_para_gerencia_bulk",
      gerencia_destino_id: finalTargetGerId,
      diretoria_destino_id: finalTargetDirId,
      origem_tipo: origemTipo,
      origem_sigla: origemSigla,
      status: novoStatus,
    });
  }
}

export async function transferirServicosParaGerenciaBulk(
  ids: string[],
  targetGerenciaId: string,
  targetDiretoriaId?: string,
  origemSigla?: string,
  novoStatus: SolicitacaoStatus = "rascunho",
  skipLog: boolean = false,
  tipoContratacao?: string
): Promise<void> {
  if (ids.length === 0) return;

  let finalTargetDirId = targetDiretoriaId || "";
  let finalTargetGerId = targetGerenciaId || "";
  let resolvedSourceDirId = "";
  let gerencias: Record<string, unknown>[] = [];

  try {
    const [gers, todasDiretorias] = await Promise.all([
      getTodasGerencias(),
      getDiretorias(),
    ]);
    gerencias = gers || [];

    if (origemSigla) {
      const origemDirObj = (todasDiretorias || []).find(
        (d: any) => String(d.sigla || "").toUpperCase() === String(origemSigla).trim().toUpperCase()
      );
      if (origemDirObj?.id) {
        resolvedSourceDirId = String(origemDirObj.id);
      } else {
        const origemGerObj = (gerencias || []).find(
          (g: any) => String(g.sigla || "").toUpperCase() === String(origemSigla).trim().toUpperCase()
        );
        if (origemGerObj?.diretoria_id) {
          resolvedSourceDirId = String(origemGerObj.diretoria_id);
        }
      }
    }

    // Se NÃO foi informada a diretoria de destino explicitamente, tenta inferir pela gerência/sigla
    if (!finalTargetDirId) {
      const dirMatched = (todasDiretorias || []).find((d: any) =>
        String(d.id) === String(finalTargetGerId) ||
        String(d.sigla).toUpperCase() === String(finalTargetGerId).toUpperCase()
      );

      if (dirMatched) {
        finalTargetDirId = String(dirMatched.id);
      } else {
        const targetGer = (gerencias || []).find((g: any) => String(g.id) === String(finalTargetGerId));
        if (targetGer?.diretoria_id) {
          finalTargetDirId = String(targetGer.diretoria_id);
        }
      }
    }

    // Com a diretoria de destino garantida, certificar que a gerência pertence a essa diretoria
    if (finalTargetDirId) {
      const gersDaDir = (gerencias || []).filter((g: any) => String(g.diretoria_id) === String(finalTargetDirId));
      const targetDirObj = (todasDiretorias || []).find((d: any) => String(d.id) === String(finalTargetDirId));
      const gerPertence = gersDaDir.some((g: any) => String(g.id) === String(finalTargetGerId));

      if (!gerPertence) {
        const gerPrincipal = gersDaDir.find((g: any) =>
          (targetDirObj?.sigla && String(g.sigla).toUpperCase() === String(targetDirObj.sigla).toUpperCase()) ||
          String(g.nome).toLowerCase().includes("diretoria") ||
          String(g.nome).toLowerCase().includes("presidência") ||
          String(g.sigla).toUpperCase().includes("PRG")
        ) || gersDaDir[0];

        if (gerPrincipal?.id) {
          finalTargetGerId = String(gerPrincipal.id);
        }
      }
    }
  } catch (e) {
    console.warn("Não foi possível inferir diretoria_id da gerência:", e);
  }

  const tagOrigem = origemSigla ? `[Transferido da Diretoria ${origemSigla}]` : "";

  if (gs.isGoogleSheetsActive()) {
    const targetGer = (gerencias || []).find((g: any) => String(g.id) === String(finalTargetGerId));
    const targetDirId = finalTargetDirId || String(targetGer?.diretoria_id || "");
    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if ((novoStatus && novoStatus !== "rascunho") || tipoContratacao) {
      const bulkItems = ids.map((id: string) => ({
        id,
        gerencia_id: finalTargetGerId,
        diretoria_id: targetDirId,
        status: novoStatus,
        ...(tipoContratacao ? { tipo_contratacao: tipoContratacao } : {}),
        updated_at: now,
      }));
      ops.push(gs.gsUpdateServicosBulkData(bulkItems));
    } else {
      ops.push(gs.gsTransferirServicosParaGerenciaBulk(ids, finalTargetGerId, targetDirId));
    }

    if (!skipLog) {
      ops.push(
        registrarLogAtividadeBulk("TRANSFERIR", "servicos", ids, {
          acao: "transferir_para_gerencia_bulk",
          gerencia_destino_id: finalTargetGerId,
          diretoria_destino_id: targetDirId,
          origem_sigla: origemSigla,
          status: novoStatus,
        })
      );
    }

    await Promise.all(ops);
    return;
  }

  const updateData: any = {
    status: novoStatus,
    gerencia_id: finalTargetGerId,
    updated_at: new Date().toISOString(),
  };
  if (tipoContratacao) {
    updateData.tipo_contratacao = tipoContratacao;
  }
  if (novoStatus === "aprovado") {
    updateData.aprovado_em = new Date().toISOString();
  }
  if (finalTargetDirId) {
    updateData.diretoria_id = finalTargetDirId;
  }

  if (tagOrigem) {
    const { data: currentRows } = await supabase
      .from("servicos")
      .select("id, observacao")
      .in("id", ids);

    if (currentRows && currentRows.length > 0) {
      for (const row of currentRows) {
        const obsAtual = row.observacao || "";
        const novaObs = obsAtual.includes(tagOrigem)
          ? obsAtual
          : obsAtual
            ? `${tagOrigem} ${obsAtual}`
            : tagOrigem;
        await supabase
          .from("servicos")
          .update({
            ...updateData,
            observacao: novaObs,
          })
          .eq("id", row.id);
      }
    } else {
      await supabase
        .from("servicos")
        .update(updateData)
        .in("id", ids);
    }
  } else {
    const { error } = await supabase
      .from("servicos")
      .update(updateData)
      .in("id", ids);

    if (error) {
      console.error("Erro ao transferir servicos em massa:", error);
      throw error;
    }
  }

  if (!skipLog) {
    await registrarLogAtividadeBulk("TRANSFERIR", "servicos", ids, {
      acao: "transferir_para_gerencia_bulk",
      gerencia_destino_id: targetGerenciaId,
      diretoria_destino_id: finalTargetDirId,
      origem_sigla: origemSigla,
    });
  }
}

export async function transferirCategoriaAquisicao(params: {
  categoria?: string;
  categorias?: string[];
  sourceDiretoriaId?: string;
  targetDiretoriaId?: string;
  targetDiretoriaIds?: string[];
  targetGerenciaId?: string;
  targetGerenciaIds?: string[];
  periodoId?: string;
  origemSigla?: string;
  incluirCustoFinanceiro?: boolean;
  knownSolicitacoes?: any[];
}): Promise<{ count: number; totalValor: number; diretoriasDestino: string[]; transferredIds?: string[] }> {
  const {
    categoria,
    categorias,
    sourceDiretoriaId,
    targetDiretoriaId,
    targetDiretoriaIds,
    targetGerenciaId,
    targetGerenciaIds,
    periodoId,
    origemSigla,
    incluirCustoFinanceiro = true,
    knownSolicitacoes,
  } = params;

  const rawCategorias = categorias && categorias.length > 0
    ? categorias
    : categoria ? [categoria] : [];
  const finalCategorias = Array.from(new Set(rawCategorias)).filter(Boolean);

  const rawDirIds = targetDiretoriaIds && targetDiretoriaIds.length > 0
    ? targetDiretoriaIds
    : targetDiretoriaId
      ? [targetDiretoriaId]
      : [];

  const finalDirIds = Array.from(new Set(rawDirIds)).filter(Boolean);
  if (finalCategorias.length === 0 || finalDirIds.length === 0) {
    throw new Error("Ao menos uma categoria e ao menos uma diretoria de destino são obrigatórios.");
  }

  const [todasGerencias, todasDiretorias] = await Promise.all([
    getTodasGerencias(),
    getDiretorias(),
  ]);
  const firstDirId = String(finalDirIds[0]);
  const gersDaFirstDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(firstDirId));
  const targetDirObj = (todasDiretorias || []).find((d: any) => String(d.id) === String(firstDirId));

  const candidateGerId = String((targetGerenciaId || (targetGerenciaIds && targetGerenciaIds[0])) || "");
  const candidateBelongs = gersDaFirstDir.some((g: any) => String(g.id) === candidateGerId);

  const gerPrincipal = gersDaFirstDir.find((g: any) =>
    (targetDirObj?.sigla && String(g.sigla).toUpperCase() === String(targetDirObj.sigla).toUpperCase()) ||
    String(g.nome).toLowerCase().includes("diretoria") ||
    String(g.nome).toLowerCase().includes("presidência") ||
    String(g.sigla).toUpperCase().includes("PRG")
  ) || gersDaFirstDir[0];

  const firstGerId = candidateBelongs
    ? candidateGerId
    : String(gerPrincipal?.id || candidateGerId || "");

  const tagOrigem = origemSigla ? `[Transferido da Diretoria ${origemSigla}]` : "";
  const tagSemCusto = origemSigla
    ? `[Categoria transferida da Diretoria ${origemSigla} sem custo financeiro]`
    : "[Categoria transferida sem custo financeiro]";

  // SUPORTE COMPLETO AO GOOGLE SHEETS
  if (gs.isGoogleSheetsActive()) {
    const finalCatsLower = new Set(finalCategorias.map(c => c.trim().toLowerCase()));

    let allSols: any[] = [];
    let itensCatalogo: any[] = [];
    try {
      const hasKnownSols = Array.isArray(knownSolicitacoes) && knownSolicitacoes.length > 0;
      const [solsResult, itensResult] = await Promise.all([
        hasKnownSols
          ? Promise.resolve(knownSolicitacoes!)
          : gs.gsGetSolicitacoes(sourceDiretoriaId ? { diretoria_id: sourceDiretoriaId } : {}),
        memoryCatalogList && memoryCatalogList.length > 0
          ? Promise.resolve(memoryCatalogList)
          : getItensCatalogo().catch(() => []),
      ]);
      allSols = solsResult || [];
      itensCatalogo = (itensResult as any[]) || [];
    } catch (e) {
      console.warn("Erro ao buscar dados no Sheets:", e);
    }

    const catPorItemId = new Map<string, string>();
    const catPorCodigo = new Map<string, string>();
    (itensCatalogo || []).forEach((item: any) => {
      const cat = String(item.categoria || "").trim().toLowerCase();
      if (item.id) catPorItemId.set(String(item.id), cat);
      if (item.codigo) catPorCodigo.set(String(item.codigo), cat);
    });

    const solsFiltradas = (allSols || []).filter((s: any) => {
      const qtd = Number(s.qtd_estimada ?? s.qtdEstimada ?? 0);
      // Ignora rascunhos não configurados com quantidade zerada
      if (s.status === "rascunho" && qtd <= 0) return false;

      const catDireta = String(s.categoria || "").trim().toLowerCase();
      if (catDireta && finalCatsLower.has(catDireta)) return true;

      const catPorId = s.item_id ? catPorItemId.get(String(s.item_id)) : undefined;
      if (catPorId && finalCatsLower.has(catPorId)) return true;

      const catPorCod = s.codigo ? catPorCodigo.get(String(s.codigo)) : undefined;
      if (catPorCod && finalCatsLower.has(catPorCod)) return true;

      return false;
    });

    const catById = new Map<string, any>();
    const catByCode = new Map<number, any>();
    (itensCatalogo || []).forEach((item: any) => {
      if (item?.id) catById.set(String(item.id).trim().toLowerCase(), item);
      const c = Number(item?.codigo);
      if (!isNaN(c) && c > 0) catByCode.set(c, item);
    });
    const catBySig = buildCatalogUniqueSignatureMap(itensCatalogo || []);

    const solsValidasIdentificadas = solsFiltradas.filter((s: any) => {
      const res = s?.id ? resolvedBySolId.get(String(s.id)) : undefined;
      return res ? hasValidMaterialIdentification(res) : hasValidMaterialIdentification(s);
    });

    const idsOrigem = solsValidasIdentificadas.map((s: any) => s.id).filter(Boolean);
    const resolvedBySolId = new Map<string, ReturnType<typeof resolveSolicitacaoMaterial>>();
    solsFiltradas.forEach((s: any) => {
      if (!s?.id) return;
      resolvedBySolId.set(
        String(s.id),
        resolveSolicitacaoMaterial({
          solicitacao: s,
          catalogoById: catById,
          catalogoByCodigo: catByCode,
          catalogoBySignature: catBySig,
        })
      );
    });

    const itensOrigemInfo = solsValidasIdentificadas.map((s: any) => {
      const res = s?.id ? resolvedBySolId.get(String(s.id)) : undefined;
      return {
        id: String(s.id),
        gerencia_id: String(s.gerencia_id || ""),
        diretoria_id: String(s.diretoria_id || sourceDiretoriaId || ""),
        status: String(s.status || ""),
        qtd_estimada: Number(s.qtd_estimada ?? s.qtdEstimada ?? 0),
        item_id: s.item_id || res?.catItem?.id || undefined,
        codigo: (res && res.codigo > 0) ? res.codigo : (Number(s.codigo) > 0 ? Number(s.codigo) : undefined),
        descricao: (res && isMeaningfulMaterialText(res.descricao))
          ? res.descricao
          : (isMeaningfulMaterialText(s.descricao) ? String(s.descricao).trim() : undefined),
        categoria: res?.categoria || s.categoria || undefined,
      };
    });
    const itensCatCount = (itensCatalogo || []).filter((i: any) => finalCatsLower.has(String(i.categoria || "").trim().toLowerCase())).length;
    const totalItens = idsOrigem.length > 0 ? idsOrigem.length : (itensCatCount > 0 ? itensCatCount : finalCategorias.length);

    const totalValor = solsValidasIdentificadas.reduce((acc: number, s: any) => {
      const q = Number(s.qtd_estimada ?? s.qtdEstimada ?? 0) || 0;
      const v = Number(s.valor_unitario ?? s.valorUnitario ?? 0) || 0;
      return acc + (q * v);
    }, 0);

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (incluirCustoFinanceiro && idsOrigem.length > 0 && firstGerId) {
      const solById = new Map<string, any>();
      solsFiltradas.forEach((s: any) => {
        if (s?.id) solById.set(String(s.id), s);
      });
      const bulkItems = idsOrigem.map((id: string) => {
        const sol = solById.get(String(id));
        const res = resolvedBySolId.get(String(id));
        const resolvedItemId = sol?.item_id || res?.catItem?.id;
        return {
          id,
          gerencia_id: firstGerId,
          diretoria_id: firstDirId,
          status: "aprovado",
          tipo_origem: "TRANSFERIDO",
          ...(resolvedItemId ? { item_id: resolvedItemId } : {}),
          ...(res && res.codigo > 0 ? { codigo: res.codigo } : {}),
          ...(res && isMeaningfulMaterialText(res.descricao) ? { descricao: res.descricao } : {}),
          ...(res && isMeaningfulMaterialText(res.categoria) ? { categoria: res.categoria } : {}),
          ...(res?.unidade ? { unidade: res.unidade } : {}),
          ...(sourceDiretoriaId ? { diretoria_origem_id: sourceDiretoriaId } : {}),
          ...(firstDirId ? { diretoria_destino_id: firstDirId } : {}),
          ...(tagOrigem
            ? { observacao: mergeTransferOriginIntoObservacao(sol?.observacao, tagOrigem) }
            : {}),
          updated_at: now,
        };
      });
      ops.push(gs.gsUpdateSolicitacoesBulkData(bulkItems));
    }

    ops.push(
      registrarLogAtividade("TRANSFERIR", "solicitacoes", finalCategorias.join(", "), {
        acao: "transferir_categoria_aquisicao",
        categorias: finalCategorias,
        solicitacao_ids: idsOrigem,
        itens_origem_info: itensOrigemInfo,
        count: totalItens,
        totalValor: incluirCustoFinanceiro ? totalValor : 0,
        sourceDiretoriaId,
        targetDiretoriaIds: finalDirIds,
        origemSigla,
        incluirCustoFinanceiro,
      }).catch((logErr) => {
        console.warn("Falha ao registrar log no Sheets:", logErr);
      })
    );

    await Promise.all(ops);

    return {
      count: totalItens,
      totalValor: incluirCustoFinanceiro ? totalValor : 0,
      diretoriasDestino: finalDirIds,
      transferredIds: idsOrigem,
    };
  }

  // SUPORTE AO SUPABASE
  let query = supabase.from("solicitacoes").select("*");
  if (sourceDiretoriaId) {
    query = query.eq("diretoria_id", sourceDiretoriaId);
  }
  if (periodoId) {
    query = query.eq("periodo_id", periodoId);
  }
  if (finalCategorias.length === 1) {
    query = query.ilike("categoria", finalCategorias[0]);
  } else {
    query = query.in("categoria", finalCategorias);
  }

  let solicitacoesData: any[] = [];
  try {
    const { data, error } = await query;
    if (!error && data) {
      solicitacoesData = data;
    }
  } catch (err) {
    console.warn("Aviso ao consultar solicitacoes no Supabase:", err);
  }

  let totalValorTransferido = 0;
  let totalItensAfetados = (solicitacoesData || []).length;
  let idsOrigem: string[] = [];
  let itensOrigemInfoSupabase: any[] = [];

  if (incluirCustoFinanceiro) {
    // CONDIÇÃO 1: Transferir itens/serviços e o custo financeiro para a(s) diretoria(s) selecionada(s)
    const solsValidas = (solicitacoesData || []).filter((s: any) => !(s.status === "rascunho" && Number(s.qtd_estimada || 0) <= 0));
    idsOrigem = solsValidas.map((s: any) => s.id).filter(Boolean);
    itensOrigemInfoSupabase = solsValidas.map((s: any) => ({
      id: String(s.id),
      gerencia_id: String(s.gerencia_id || ""),
      diretoria_id: String(s.diretoria_id || sourceDiretoriaId || ""),
      status: String(s.status || ""),
      qtd_estimada: Number(s.qtd_estimada || 0),
    }));
    const valorOriginal = solsValidas.reduce((acc: number, s: any) => {
      const q = Number(s.qtd_estimada) || 0;
      const v = Number(s.valor_unitario) || 0;
      return acc + (q * v);
    }, 0);

    totalValorTransferido = valorOriginal;
    totalItensAfetados = idsOrigem.length;

    if (idsOrigem.length > 0 && firstGerId) {
      await transferirSolicitacoesParaGerenciaBulk(idsOrigem, firstGerId, firstDirId, origemSigla, "aprovado", true);
    }

    // Para as demais diretorias de destino: clona com quantidades e valores com status "aprovado"
    for (let i = 1; i < finalDirIds.length; i++) {
      const dirId = finalDirIds[i];
      const gersDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(dirId));
      const gerId = gersDaDir[0]?.id || "";
      if (!gerId) continue;

      for (const sol of (solicitacoesData || [])) {
        try {
          const clonePayload: Record<string, any> = {
            periodo_id: sol.periodo_id || periodoId,
            diretoria_id: dirId,
            gerencia_id: gerId,
            item_id: sol.item_id,
            valor_unitario: sol.valor_unitario,
            qtd_estimada: sol.qtd_estimada,
            prioridade: sol.prioridade || "Média",
            observacao: tagOrigem ? `${tagOrigem} ${sol.observacao || ""}`.trim() : sol.observacao,
            status: "aprovado",
            aprovado_em: new Date().toISOString(),
            tipo_origem: "TRANSFERIDO",
            diretoria_origem_id: sourceDiretoriaId || sol.diretoria_id || null,
            diretoria_destino_id: dirId,
          };
          const { error: cloneErr } = await supabase.from("solicitacoes").insert([clonePayload]);
          if (cloneErr && isMissingOriginColumnError(cloneErr)) {
            await supabase.from("solicitacoes").insert([stripOriginColumns(clonePayload)]);
          }
        } catch (e) {
          console.warn("Erro ao clonar para diretorias extras no Supabase:", e);
        }
      }
    }
  } else {
    // CONDIÇÃO 2: Transferir apenas a categoria e itens para a(s) diretoria(s) sem enviar o custo financeiro
    let queryItens = supabase
      .from("itens_catalogo")
      .select("id, codigo, descricao, categoria, unidade, valor_unitario");

    if (finalCategorias.length === 1) {
      queryItens = queryItens.ilike("categoria", finalCategorias[0]);
    } else {
      queryItens = queryItens.in("categoria", finalCategorias);
    }

    let itensCatalogo: any[] = [];
    try {
      const { data: catData } = await queryItens;
      if (catData) itensCatalogo = catData;
    } catch (e) {
      console.warn("Erro ao buscar itens_catalogo no Supabase:", e);
    }

    const itensReferencia = (itensCatalogo && itensCatalogo.length > 0)
      ? itensCatalogo
      : (solicitacoesData || []);

    totalValorTransferido = 0; // SEM CUSTO FINANCEIRO
    totalItensAfetados = itensReferencia.length;

    for (const dirId of finalDirIds) {
      const gersDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(dirId));
      const gerId = (finalDirIds.length === 1 && targetGerenciaId) ? targetGerenciaId : (gersDaDir[0]?.id || "");
      if (!gerId) continue;

      let existingItemIds = new Set<string>();
      try {
        const { data: solsExistentesDestino } = await supabase
          .from("solicitacoes")
          .select("id, item_id")
          .eq("diretoria_id", dirId)
          .eq("periodo_id", periodoId || "");
        existingItemIds = new Set((solsExistentesDestino || []).map((s: any) => s.item_id).filter(Boolean));
      } catch (e) {
        console.warn("Aviso ao checar sols existentes:", e);
      }

      for (const itemRef of itensReferencia) {
        const itemId = itemRef.id || itemRef.item_id;
        if (itemId && existingItemIds.has(itemId)) {
          continue;
        }

        try {
          const semCustoPayload: Record<string, any> = {
            periodo_id: periodoId || itemRef.periodo_id,
            diretoria_id: dirId,
            gerencia_id: gerId,
            item_id: itemId || null,
            valor_unitario: Number(itemRef.valor_unitario) || 0,
            qtd_estimada: 0, // Custo financeiro ZERO
            prioridade: "Média",
            observacao: tagSemCusto,
            status: "rascunho",
            tipo_origem: "TRANSFERIDO",
            diretoria_origem_id: sourceDiretoriaId || null,
            diretoria_destino_id: dirId,
          };
          const { error: semCustoErr } = await supabase.from("solicitacoes").insert([semCustoPayload]);
          if (semCustoErr && isMissingOriginColumnError(semCustoErr)) {
            await supabase.from("solicitacoes").insert([stripOriginColumns(semCustoPayload)]);
          }
        } catch (e) {
          console.warn("Erro ao inserir solicitacao sem custo no Supabase:", e);
        }
      }
    }
  }

  try {
    await registrarLogAtividade("TRANSFERIR", "solicitacoes", finalCategorias.join(", "), {
      acao: "transferir_categoria_aquisicao",
      categorias: finalCategorias,
      solicitacao_ids: idsOrigem,
      itens_origem_info: itensOrigemInfoSupabase,
      count: totalItensAfetados,
      totalValor: totalValorTransferido,
      sourceDiretoriaId,
      targetDiretoriaIds: finalDirIds,
      origemSigla,
      incluirCustoFinanceiro,
    });
  } catch (e) {
    console.warn("Falha ao registrar log de atividade:", e);
  }

  return { count: totalItensAfetados, totalValor: totalValorTransferido, diretoriasDestino: finalDirIds };
}

export async function transferirContratoServicos(params: {
  contrato?: string;
  contratos?: string[];
  sourceDiretoriaId?: string;
  targetDiretoriaId?: string;
  targetDiretoriaIds?: string[];
  targetGerenciaId?: string;
  targetGerenciaIds?: string[];
  periodoId?: string;
  origemSigla?: string;
  incluirCustoFinanceiro?: boolean;
  knownServicos?: any[];
}): Promise<{ count: number; totalValor: number; diretoriasDestino: string[]; transferredIds?: string[] }> {
  const {
    contrato,
    contratos,
    sourceDiretoriaId,
    targetDiretoriaId,
    targetDiretoriaIds,
    targetGerenciaId,
    targetGerenciaIds,
    periodoId,
    origemSigla,
    incluirCustoFinanceiro = true,
    knownServicos,
  } = params;

  const rawContratos = contratos && contratos.length > 0
    ? contratos
    : contrato ? [contrato] : [];
  const finalContratos = Array.from(new Set(rawContratos)).filter(Boolean);

  const rawDirIds = targetDiretoriaIds && targetDiretoriaIds.length > 0
    ? targetDiretoriaIds
    : targetDiretoriaId
      ? [targetDiretoriaId]
      : [];

  const finalDirIds = Array.from(new Set(rawDirIds)).filter(Boolean);
  if (finalContratos.length === 0 || finalDirIds.length === 0) {
    throw new Error("Ao menos um contrato e ao menos uma diretoria de destino são obrigatórios.");
  }

  const [todasGerencias, todasDiretorias] = await Promise.all([
    getTodasGerencias(),
    getDiretorias(),
  ]);
  const firstDirId = String(finalDirIds[0]);
  const gersDaFirstDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(firstDirId));
  const targetDirObj = (todasDiretorias || []).find((d: any) => String(d.id) === String(firstDirId));

  const candidateGerId = String((targetGerenciaId || (targetGerenciaIds && targetGerenciaIds[0])) || "");
  const candidateBelongs = gersDaFirstDir.some((g: any) => String(g.id) === candidateGerId);

  const gerPrincipal = gersDaFirstDir.find((g: any) =>
    (targetDirObj?.sigla && String(g.sigla).toUpperCase() === String(targetDirObj.sigla).toUpperCase()) ||
    String(g.nome).toLowerCase().includes("diretoria") ||
    String(g.nome).toLowerCase().includes("presidência") ||
    String(g.sigla).toUpperCase().includes("PRG")
  ) || gersDaFirstDir[0];

  const firstGerId = candidateBelongs
    ? candidateGerId
    : String(gerPrincipal?.id || candidateGerId || "");

  const tagOrigem = origemSigla ? `[Transferido da Diretoria ${origemSigla}]` : "";
  const tagSemCusto = origemSigla
    ? `[Contrato transferido da Diretoria ${origemSigla} sem custo financeiro]`
    : "[Contrato transferido sem custo financeiro]";

  // SUPORTE AO GOOGLE SHEETS
  if (gs.isGoogleSheetsActive()) {
    let allServicos: any[] = [];
    try {
      if (Array.isArray(knownServicos) && knownServicos.length > 0) {
        allServicos = knownServicos;
      } else {
        allServicos = await gs.gsGetServicos(sourceDiretoriaId ? { diretoria_id: sourceDiretoriaId } : {});
      }
    } catch (e) {
      console.warn("Erro ao buscar serviços no Sheets:", e);
    }

    const finalContratosSet = new Set(finalContratos.map(c => String(c).trim()));
    const servicosFiltrados = (allServicos || []).filter((s: any) =>
      finalContratosSet.has(String(s.contrato || s.numero_termo || "").trim())
    );

    const idsOrigem = servicosFiltrados.map((s: any) => s.id).filter(Boolean);
    const servicosOrigemInfo = servicosFiltrados.map((s: any) => ({
      id: String(s.id),
      gerencia_id: String(s.gerencia_id || ""),
      diretoria_id: String(s.diretoria_id || sourceDiretoriaId || ""),
      status: String(s.status || ""),
      estimativa_valor: Number(s.estimativa_valor ?? s.estimativaValor ?? s.dotacao_orcamentaria ?? s.dotacaoOrcamentaria ?? 0),
    }));
    const totalServicos = idsOrigem.length > 0 ? idsOrigem.length : finalContratos.length;
    const totalValor = servicosFiltrados.reduce((acc: number, s: any) => {
      const val = Number(s.estimativa_valor ?? s.estimativaValor ?? s.dotacao_orcamentaria ?? s.dotacaoOrcamentaria ?? 0) || 0;
      return acc + val;
    }, 0);

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (incluirCustoFinanceiro && idsOrigem.length > 0 && firstGerId) {
      const bulkItems = idsOrigem.map((id: string) => ({
        id,
        gerencia_id: firstGerId,
        diretoria_id: firstDirId,
        status: "aprovado",
        updated_at: now,
      }));
      ops.push(gs.gsUpdateServicosBulkData(bulkItems));
    }

    ops.push(
      registrarLogAtividade("TRANSFERIR", "servicos", finalContratos.join(", "), {
        acao: "transferir_contrato_servicos",
        contratos: finalContratos,
        servico_ids: idsOrigem,
        servicos_origem_info: servicosOrigemInfo,
        count: totalServicos,
        totalValor: incluirCustoFinanceiro ? totalValor : 0,
        sourceDiretoriaId,
        targetDiretoriaIds: finalDirIds,
        origemSigla,
        incluirCustoFinanceiro,
      }).catch((logErr) => {
        console.warn("Falha ao registrar log de serviços no Sheets:", logErr);
      })
    );

    await Promise.all(ops);

    return {
      count: totalServicos,
      totalValor: incluirCustoFinanceiro ? totalValor : 0,
      diretoriasDestino: finalDirIds,
      transferredIds: idsOrigem,
    };
  }

  // SUPORTE AO SUPABASE
  let query = supabase.from("servicos").select("*");
  if (sourceDiretoriaId) {
    query = query.eq("diretoria_id", sourceDiretoriaId);
  }
  if (periodoId) {
    query = query.eq("periodo_id", periodoId);
  }
  if (finalContratos.length === 1) {
    query = query.eq("contrato", finalContratos[0]);
  } else {
    query = query.in("contrato", finalContratos);
  }

  let servicosData: any[] = [];
  try {
    const { data, error } = await query;
    if (!error && data) {
      servicosData = data;
    }
  } catch (err) {
    console.warn("Aviso ao consultar servicos no Supabase:", err);
  }

  let totalValorTransferido = 0;
  const totalServicosAfetados = (servicosData || []).length;
  let idsOrigem: string[] = [];
  let servicosOrigemInfoSupabase: any[] = [];

  if (incluirCustoFinanceiro) {
    idsOrigem = (servicosData || []).map((s: any) => s.id).filter(Boolean);
    servicosOrigemInfoSupabase = (servicosData || []).map((s: any) => ({
      id: String(s.id),
      gerencia_id: String(s.gerencia_id || ""),
      diretoria_id: String(s.diretoria_id || sourceDiretoriaId || ""),
      status: String(s.status || ""),
      estimativa_valor: Number(s.estimativa_valor || 0),
    }));
    const valorOriginal = (servicosData || []).reduce((acc: number, s: any) => {
      const val = Number(s.estimativa_valor) || Number(s.dotacao_orcamentaria) || 0;
      return acc + val;
    }, 0);

    totalValorTransferido = valorOriginal;

    if (idsOrigem.length > 0 && firstGerId) {
      await transferirServicosParaGerenciaBulk(idsOrigem, firstGerId, firstDirId, origemSigla, "aprovado", true);
    }

    // Para as demais diretorias de destino: clona os serviços com valores
    for (let i = 1; i < finalDirIds.length; i++) {
      const dirId = finalDirIds[i];
      const gersDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(dirId));
      const gerId = gersDaDir[0]?.id || "";
      if (!gerId) continue;

      for (const serv of (servicosData || [])) {
        const { id, created_at, updated_at, ...cleanServ } = serv;
        try {
          await supabase.from("servicos").insert([{
            ...cleanServ,
            periodo_id: serv.periodo_id || periodoId,
            diretoria_id: dirId,
            gerencia_id: gerId,
            observacao: tagOrigem ? `${tagOrigem} ${serv.observacao || ""}`.trim() : serv.observacao,
            status: "aprovado",
            aprovado_em: new Date().toISOString(),
          }]);
        } catch (e) {
          console.warn("Erro ao inserir servico clonado no Supabase:", e);
        }
      }
    }
  } else {
    totalValorTransferido = 0;

    for (const dirId of finalDirIds) {
      const gersDaDir = (todasGerencias || []).filter((g: any) => String(g.diretoria_id) === String(dirId));
      const gerId = (finalDirIds.length === 1 && targetGerenciaId) ? targetGerenciaId : (gersDaDir[0]?.id || "");
      if (!gerId) continue;

      for (const serv of (servicosData || [])) {
        const { id, created_at, updated_at, ...cleanServ } = serv;
        try {
          await supabase.from("servicos").insert([{
            ...cleanServ,
            periodo_id: serv.periodo_id || periodoId,
            diretoria_id: dirId,
            gerencia_id: gerId,
            estimativa_valor: 0,
            dotacao_orcamentaria: 0,
            observacao: tagSemCusto,
            status: "rascunho",
          }]);
        } catch (e) {
          console.warn("Erro ao inserir servico sem custo no Supabase:", e);
        }
      }
    }
  }

  await registrarLogAtividade("TRANSFERIR", "servicos", finalContratos.join(", "), {
    acao: "transferir_contrato_servicos",
    contratos: finalContratos,
    servico_ids: idsOrigem,
    servicos_origem_info: servicosOrigemInfoSupabase,
    count: totalServicosAfetados,
    totalValor: totalValorTransferido,
    sourceDiretoriaId,
    targetDiretoriaIds: finalDirIds,
    origemSigla,
    incluirCustoFinanceiro,
  });

  return { count: totalServicosAfetados, totalValor: totalValorTransferido, diretoriasDestino: finalDirIds };
}

export interface HistoricoTransferenciaItem {
  id: string;
  created_at: string;
  tipoRegistro: "categoria" | "contrato" | "bulk" | "item";
  titulo: string;
  descricao: string;
  sourceDiretoriaId?: string;
  sourceDiretoriaSigla?: string;
  targetDiretoriaIds?: string[];
  targetDiretoriaSiglas?: string[];
  count?: number;
  totalValor?: number;
  incluirCustoFinanceiro?: boolean;
  detalhes: any;
}

export async function getHistoricoTransferencias(params: {
  tipo: "aquisicao" | "servicos";
  diretoriaId?: string;
  limit?: number;
}): Promise<HistoricoTransferenciaItem[]> {
  const { tipo, diretoriaId, limit = 20 } = params;
  const tabela = tipo === "aquisicao" ? "solicitacoes" : "servicos";

  let logs: any[] = [];
  let todasDiretorias: any[] = [];
  try {
    const [todosLogs, dirsResult] = await Promise.all([
      getLogsAtividades(),
      getDiretorias().catch(() => []),
    ]);
    todasDiretorias = dirsResult || [];

    // 1. Coleta IDs de logs de transferência que já foram desfeitos e timestamp do último DESFAZER por item
    const logsDesfeitosIds = new Set<string>();
    const itemUltimoDesfazerTs = new Map<string, number>();

    (todosLogs || []).forEach((l: any) => {
      if (l.acao === "DESFAZER") {
        if (l.registro_id) logsDesfeitosIds.add(String(l.registro_id));
        let det: any = {};
        if (typeof l.detalhes === "string") {
          try { det = JSON.parse(l.detalhes); } catch { det = {}; }
        } else if (typeof l.detalhes === "object" && l.detalhes) {
          det = l.detalhes;
        }
        if (det.log_original_id) logsDesfeitosIds.add(String(det.log_original_id));

        const desfazerTs = l.created_at ? new Date(l.created_at).getTime() : 0;
        if (Array.isArray(det.solicitacao_ids)) {
          det.solicitacao_ids.forEach((id: any) => {
            const key = String(id);
            const prev = itemUltimoDesfazerTs.get(key) || 0;
            if (desfazerTs > prev) itemUltimoDesfazerTs.set(key, desfazerTs);
          });
        }
        if (Array.isArray(det.servico_ids)) {
          det.servico_ids.forEach((id: any) => {
            const key = String(id);
            const prev = itemUltimoDesfazerTs.get(key) || 0;
            if (desfazerTs > prev) itemUltimoDesfazerTs.set(key, desfazerTs);
          });
        }
      }
    });

    // 2. Persistência de segurança via localStorage no cliente
    if (typeof window !== "undefined") {
      try {
        const cachedUndone = JSON.parse(localStorage.getItem("pac_transferencias_desfeitas_ids") || "[]");
        (cachedUndone || []).forEach((id: string) => logsDesfeitosIds.add(String(id)));
      } catch (e) {
        console.warn("Aviso ao ler transferencias desfeitas do storage:", e);
      }
    }

    // 3. Filtra apenas transferências ativas que NÃO foram desfeitas e não foram deletadas
    logs = (todosLogs || []).filter(
      (l: any) => {
        if (l.tabela_afetada !== tabela) return false;
        if (l.acao !== "TRANSFERIR") return false;
        const isDeleted =
          l.is_deleted === true ||
          String(l.is_deleted).toLowerCase() === "true" ||
          Boolean(l.deleted_at && String(l.deleted_at).trim() !== "");
        if (isDeleted) return false;
        if (logsDesfeitosIds.has(String(l.id))) return false;

        let det: any = {};
        if (typeof l.detalhes === "string") {
          try { det = JSON.parse(l.detalhes); } catch { det = {}; }
        } else if (typeof l.detalhes === "object" && l.detalhes) {
          det = l.detalhes;
        }

        const transferTs = l.created_at ? new Date(l.created_at).getTime() : 0;

        // Só oculta se o item foi desfeito APÓS o momento desta transferência
        if (l.registro_id) {
          const lastUndone = itemUltimoDesfazerTs.get(String(l.registro_id)) || 0;
          if (lastUndone > 0 && lastUndone >= transferTs) return false;
        }

        // Só oculta o lote se TODOS os IDs dos itens deste lote foram desfeitos APÓS o momento desta transferência
        const itemIds = det.solicitacao_ids || det.servico_ids;
        if (
          Array.isArray(itemIds) &&
          itemIds.length > 0 &&
          itemIds.every((id: any) => {
            const lastUndone = itemUltimoDesfazerTs.get(String(id)) || 0;
            return lastUndone > 0 && lastUndone >= transferTs;
          })
        ) {
          return false;
        }

        return true;
      }
    );
  } catch (e) {
    console.warn("Erro ao buscar logs de transferências:", e);
  }

  if (todasDiretorias.length === 0) {
    todasDiretorias = await getDiretorias().catch(() => []);
  }
  const dirMap = new Map<string, string>();
  (todasDiretorias || []).forEach((d: any) => {
    if (d.id) dirMap.set(String(d.id), d.sigla || d.nome || String(d.id));
  });

  const itens: HistoricoTransferenciaItem[] = [];

  for (const log of logs) {
    let det: any = {};
    if (typeof log.detalhes === "string") {
      try {
        det = JSON.parse(log.detalhes);
      } catch {
        det = {};
      }
    } else if (typeof log.detalhes === "object" && log.detalhes) {
      det = log.detalhes;
    }

    // Se for log técnico de "transferir_para_gerencia_bulk", verifica se já existe outro log ativo de categoria/contrato
    // correspondente ou se já cobriu os mesmos itens para evitar duplicatas visuais residuais
    if (det.acao === "transferir_para_gerencia_bulk") {
      const temLogEquivalente = logs.some((outro: any) => {
        if (String(outro.id) === String(log.id)) return false;
        let odet: any = {};
        try {
          odet = typeof outro.detalhes === "string" ? JSON.parse(outro.detalhes) : (outro.detalhes || {});
        } catch {
          odet = {};
        }
        if (odet.acao === "transferir_categoria_aquisicao" || odet.acao === "transferir_contrato_servicos") {
          const mesmoDestino = (Array.isArray(odet.targetDiretoriaIds) && det.diretoria_destino_id && odet.targetDiretoriaIds.includes(String(det.diretoria_destino_id)));
          const mesmosItens = Array.isArray(odet.solicitacao_ids) && (
            (log.registro_id && odet.solicitacao_ids.includes(String(log.registro_id))) ||
            (Array.isArray(det.solicitacao_ids) && det.solicitacao_ids.some((id: any) => odet.solicitacao_ids.includes(String(id))))
          );
          if (mesmoDestino || mesmosItens) return true;
        }
        return false;
      });
      if (temLogEquivalente) {
        continue;
      }
    }

    const sourceId = det.sourceDiretoriaId ? String(det.sourceDiretoriaId) : undefined;
    const rawTargets: any[] = Array.isArray(det.targetDiretoriaIds)
      ? det.targetDiretoriaIds
      : det.diretoria_destino_id
      ? [det.diretoria_destino_id]
      : [];
    const targetIds = rawTargets.map(String).filter(Boolean);

    // Se houver filtro de diretoria, confere se é origem ou destino
    if (diretoriaId) {
      const matchSource = sourceId === String(diretoriaId);
      const matchTarget = targetIds.includes(String(diretoriaId));
      if (!matchSource && !matchTarget) {
        continue;
      }
    }

    const sourceSigla = det.origemSigla || (sourceId ? dirMap.get(sourceId) : undefined) || "Origem";
    const targetSiglas = targetIds.map(id => dirMap.get(id) || id);

    let tipoRegistro: "categoria" | "contrato" | "bulk" | "item" = "item";
    let titulo = "";
    let descricao = "";

    if (det.acao === "transferir_categoria_aquisicao" || det.categorias) {
      tipoRegistro = "categoria";
      const cats: string[] = det.categorias || (log.registro_id ? [log.registro_id] : []);
      titulo = cats.length === 1 ? `Categoria: ${cats[0]}` : `${cats.length} Categorias: ${cats.join(", ")}`;
      descricao = `De: ${sourceSigla} → Para: ${targetSiglas.join(", ") || "Destino"}`;
    } else if (det.acao === "transferir_contrato_servicos" || det.contratos) {
      tipoRegistro = "contrato";
      const contratos: string[] = det.contratos || (log.registro_id ? [log.registro_id] : []);
      titulo = contratos.length === 1 ? `Contrato: ${contratos[0]}` : `${contratos.length} Contratos: ${contratos.join(", ")}`;
      descricao = `De: ${sourceSigla} → Para: ${targetSiglas.join(", ") || "Destino"}`;
    } else {
      tipoRegistro = "bulk";
      titulo = tipo === "aquisicao" ? `Itens de Aquisição (${det.count || 1})` : `Serviços (${det.count || 1})`;
      descricao = `De: ${sourceSigla} → Para: ${targetSiglas.join(", ") || "Destino"}`;
    }

    itens.push({
      id: log.id,
      created_at: log.created_at,
      tipoRegistro,
      titulo,
      descricao,
      sourceDiretoriaId: sourceId,
      sourceDiretoriaSigla: sourceSigla,
      targetDiretoriaIds: targetIds,
      targetDiretoriaSiglas: targetSiglas,
      count: det.count,
      totalValor: det.totalValor,
      incluirCustoFinanceiro: det.incluirCustoFinanceiro !== false,
      detalhes: det,
    });

    if (itens.length >= limit) break;
  }

  return itens;
}

export async function desfazerTransferenciaAquisicao(params: {
  logId?: string;
  categorias?: string[];
  sourceDiretoriaId?: string;
  targetDiretoriaIds?: string[];
  incluirCustoFinanceiro?: boolean;
  origemSigla?: string;
  solicitacaoIds?: string[];
  itensOrigemInfo?: any[];
}): Promise<{ count: number; restoredToDiretoria: string }> {
  const { logId } = params;
  let {
    categorias,
    sourceDiretoriaId,
    targetDiretoriaIds,
    incluirCustoFinanceiro = true,
    origemSigla,
    solicitacaoIds,
  } = params;

  let logItensOrigemInfo: any[] = Array.isArray(params.itensOrigemInfo) ? params.itensOrigemInfo : [];

  if (logId) {
    if (typeof window !== "undefined") {
      try {
        const cached = JSON.parse(localStorage.getItem("pac_transferencias_desfeitas_ids") || "[]");
        if (!cached.includes(String(logId))) {
          cached.push(String(logId));
          localStorage.setItem("pac_transferencias_desfeitas_ids", JSON.stringify(cached));
        }
      } catch (e) {
        console.warn("Aviso ao salvar transferencia desfeita no storage:", e);
      }
    }

    // Só busca o log no servidor se faltar informação essencial (ex: solicitacaoIds ou sourceDiretoriaId)
    const precisaBuscarLog =
      !solicitacaoIds ||
      solicitacaoIds.length === 0 ||
      !sourceDiretoriaId ||
      (incluirCustoFinanceiro && logItensOrigemInfo.length === 0);

    if (precisaBuscarLog) {
      try {
        const logs = await getLogsAtividades();
        let logRow = (logs || []).find((l: any) => String(l.id) === String(logId));
        if (!logRow) {
          const lixeira = await getLixeiraLogsAtividades().catch(() => []);
          logRow = (lixeira || []).find((l: any) => String(l.id) === String(logId));
        }
        if (logRow) {
          let det: any = {};
          if (typeof logRow.detalhes === "string") {
            try { det = JSON.parse(logRow.detalhes); } catch { det = {}; }
          } else if (typeof logRow.detalhes === "object" && logRow.detalhes) {
            det = logRow.detalhes;
          }

          if (!categorias && det.categorias) categorias = det.categorias;
          if (!sourceDiretoriaId && det.sourceDiretoriaId) sourceDiretoriaId = det.sourceDiretoriaId;
          if (!targetDiretoriaIds && det.targetDiretoriaIds) targetDiretoriaIds = det.targetDiretoriaIds;
          if (!origemSigla && (det.origemSigla || det.sourceDiretoriaSigla)) origemSigla = det.origemSigla || det.sourceDiretoriaSigla;
          if (det.incluirCustoFinanceiro !== undefined) incluirCustoFinanceiro = det.incluirCustoFinanceiro;
          if (!solicitacaoIds && det.solicitacao_ids) solicitacaoIds = det.solicitacao_ids;
          if (logItensOrigemInfo.length === 0 && Array.isArray(det.itens_origem_info)) {
            logItensOrigemInfo = det.itens_origem_info;
          }
        }
      } catch (e) {
        console.warn("Erro ao buscar log original:", e);
      }
    }
  }

  const targetDirIds = (targetDiretoriaIds && targetDiretoriaIds.length > 0)
    ? targetDiretoriaIds
    : [];

  const [todasDiretorias, todasGerencias] = await Promise.all([
    getDiretorias(),
    getTodasGerencias(),
  ]);

  if (!sourceDiretoriaId && origemSigla) {
    const dFound = (todasDiretorias || []).find((d: any) =>
      String(d.sigla).toUpperCase() === String(origemSigla).toUpperCase()
    );
    if (dFound?.id) sourceDiretoriaId = String(dFound.id);
  }
  if (!sourceDiretoriaId && todasDiretorias && todasDiretorias.length > 0) {
    sourceDiretoriaId = String(todasDiretorias[0].id);
  }

  const dirOrigemObj = (todasDiretorias || []).find((d: any) =>
    String(d.id) === String(sourceDiretoriaId) ||
    String(d.sigla).toUpperCase() === String(sourceDiretoriaId).toUpperCase() ||
    (origemSigla && String(d.sigla).toUpperCase() === String(origemSigla).toUpperCase())
  );
  const finalSourceDirId = dirOrigemObj?.id ? String(dirOrigemObj.id) : String(sourceDiretoriaId || "");

  const gersOrigem = (todasGerencias || []).filter((g: any) =>
    String(g.diretoria_id) === String(finalSourceDirId) ||
    (dirOrigemObj?.id && String(g.diretoria_id) === String(dirOrigemObj.id))
  );
  const gerenciaOrigemId = String(gersOrigem[0]?.id || todasGerencias[0]?.id || "");

  let totalRestaurados = 0;
  const idsParaReverterSet = new Set<string>();

  // 1. Se recebemos solicitacaoIds explícitos no log ou parâmetros:
  // Usa ESTRITAMENTE esses IDs para não varrer itens alheios nem duplicar rascunhos!
  if (solicitacaoIds && solicitacaoIds.length > 0) {
    solicitacaoIds.forEach(id => idsParaReverterSet.add(String(id)));
  }

  // 2. Se NÃO temos solicitacaoIds (somente em logs legados antigos):
  // Faz busca cuidadosa nas diretorias de destino, exigindo a tag explícita de transferência
  if (idsParaReverterSet.size === 0) {
    const norm = (str: string) =>
      String(str || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim()
        .toLowerCase();

    const catsNormSet = new Set((categorias || []).map(norm));

    // Mapa de itens do catálogo para cruzamento de categorias
    const itensCat = await getItensCatalogo().catch(() => []);
    const catPorItemId = new Map<string, string>();
    const catPorCodigo = new Map<number, string>();
    (itensCat || []).forEach((c: any) => {
      const cNorm = norm(c.categoria || "");
      if (c.id) catPorItemId.set(String(c.id).toLowerCase(), cNorm);
      const codeNum = Number(c.codigo);
      if (!isNaN(codeNum) && codeNum > 0) catPorCodigo.set(codeNum, cNorm);
    });

    const matchCategoriaItem = (s: any) => {
      if (catsNormSet.size === 0) return false;
      const catDireta = norm(s.categoria);
      if (catDireta && catsNormSet.has(catDireta)) return true;
      if (s.item_id && catPorItemId.has(String(s.item_id).toLowerCase())) {
        const c = catPorItemId.get(String(s.item_id).toLowerCase());
        if (c && catsNormSet.has(c)) return true;
      }
      const codeNum = Number(s.codigo);
      if (!isNaN(codeNum) && codeNum > 0 && catPorCodigo.has(codeNum)) {
        const c = catPorCodigo.get(codeNum);
        if (c && catsNormSet.has(c)) return true;
      }
      return false;
    };

    if (gs.isGoogleSheetsActive() && targetDirIds.length > 0) {
      const destLists = await Promise.all(
        targetDirIds.map(tDirId => gs.gsGetSolicitacoes({ diretoria_id: tDirId }).catch(() => []))
      );
      destLists.forEach((destSols: any[]) => {
        (destSols || []).forEach((s: any) => {
          const matchCat = matchCategoriaItem(s);
          const sObs = String(s.observacao || "");
          const matchObs = sObs.includes("[Transferido da Diretoria") ||
            (origemSigla ? sObs.includes(`[Transferido da Diretoria ${origemSigla}]`) : false);
          const hasQtd = Number(s.qtd_estimada || 0) > 0;

          if (matchObs && (hasQtd || matchCat)) {
            idsParaReverterSet.add(String(s.id));
          }
        });
      });
    } else if (targetDirIds.length > 0) {
      for (const tDirId of targetDirIds) {
        try {
          const { data: solsDest } = await supabase
            .from("solicitacoes")
            .select("id, item_id, codigo, categoria, observacao, qtd_estimada")
            .eq("diretoria_id", tDirId);

          (solsDest || []).forEach((s: any) => {
            const matchCat = matchCategoriaItem(s);
            const sObs = String(s.observacao || "");
            const matchObs = sObs.includes("[Transferido da Diretoria") ||
              (origemSigla ? sObs.includes(`[Transferido da Diretoria ${origemSigla}]`) : false);
            const hasQtd = Number(s.qtd_estimada || 0) > 0;

            if (matchObs && (hasQtd || matchCat)) {
              idsParaReverterSet.add(String(s.id));
            }
          });
        } catch (e) {
          console.warn("Aviso ao buscar solicitacoes do destino no Supabase:", e);
        }
      }
    }
  }

  const idsParaReverter = Array.from(idsParaReverterSet).filter(Boolean);

  // SUPORTE AO GOOGLE SHEETS
  if (gs.isGoogleSheetsActive()) {
    const ops: Promise<any>[] = [];

    if (idsParaReverter.length > 0) {
      if (incluirCustoFinanceiro) {
        const now = new Date().toISOString();
        const infoMap = new Map(logItensOrigemInfo.map((i: any) => [String(i.id), i]));
        const bulkUpdates = idsParaReverter.map((sId: string) => {
          const info = infoMap.get(String(sId));
          return {
            id: sId,
            gerencia_id: info?.gerencia_id || gerenciaOrigemId,
            diretoria_id: info?.diretoria_id || finalSourceDirId,
            status: info?.status || "aprovado",
            tipo_origem: "NATIVO",
            diretoria_origem_id: null,
            diretoria_destino_id: null,
            updated_at: now,
          };
        });
        ops.push(gs.gsUpdateSolicitacoesBulkData(bulkUpdates));
      } else {
        ops.push(gs.gsDeleteSolicitacoesBulk(idsParaReverter));
      }
      totalRestaurados = idsParaReverter.length;
    }

    if (logId) {
      ops.push(
        deleteLogAtividade(logId).catch((e) => {
          console.warn("Aviso ao marcar log original como excluído:", e);
        })
      );
    }

    ops.push(
      registrarLogAtividade("DESFAZER", "solicitacoes", logId || "manual", {
        acao: "desfazer_transferencia_aquisicao",
        log_original_id: logId,
        categorias,
        solicitacao_ids: idsParaReverter,
        sourceDiretoriaId: finalSourceDirId,
        targetDiretoriaIds,
        count: totalRestaurados,
      }).catch((e) => {
        console.warn("Erro ao registrar log de desfazer:", e);
      })
    );

    await Promise.all(ops);

    // Limpeza assíncrona em segundo plano de eventuais logs acompanhantes (não bloqueia a UI)
    if (idsParaReverter.length > 0) {
      void (async () => {
        try {
          const allLogs = await getLogsAtividades();
          const idsSet = new Set(idsParaReverter.map(String));
          const companionIds: string[] = [];
          for (const l of (allLogs || [])) {
            if (String(l.id) === String(logId)) continue;
            if (l.acao === "TRANSFERIR" && !l.is_deleted && !l.deleted_at) {
              if (l.registro_id && idsSet.has(String(l.registro_id))) {
                companionIds.push(String(l.id));
              } else {
                let d: any = {};
                try {
                  d = typeof l.detalhes === "string" ? JSON.parse(l.detalhes) : (l.detalhes || {});
                } catch {
                  d = {};
                }
                if (Array.isArray(d.solicitacao_ids) && d.solicitacao_ids.some((sId: any) => idsSet.has(String(sId)))) {
                  companionIds.push(String(l.id));
                }
              }
            }
          }
          if (companionIds.length > 0) {
            await deleteLogsAtividadeBulk(companionIds).catch(() => {});
          }
        } catch {
          // ignore background cleanup error
        }
      })();
    }

    return { count: totalRestaurados, restoredToDiretoria: finalSourceDirId };
  }

  // SUPORTE AO SUPABASE
  if (idsParaReverter.length > 0) {
    if (incluirCustoFinanceiro) {
      const infoMap = new Map((logItensOrigemInfo || []).map((i: any) => [String(i.id), i]));
      const { data: currentRows } = await supabase
        .from("solicitacoes")
        .select("id, observacao, gerencia_id")
        .in("id", idsParaReverter);
      const currentById = new Map((currentRows || []).map((r: any) => [String(r.id), r]));
      const gersOrigemIds = new Set(gersOrigem.map((g: any) => String(g.id)));

      await Promise.all(
        idsParaReverter.map(async (sId) => {
          const info = infoMap.get(String(sId));
          const cur = currentById.get(String(sId));
          const curGerId = cur?.gerencia_id ? String(cur.gerencia_id) : "";
          const restoredGerId =
            info?.gerencia_id ||
            (curGerId && gersOrigemIds.has(curGerId) ? curGerId : gerenciaOrigemId);
          const cleanObs = cur?.observacao ? stripTransferOriginTags(cur.observacao) : undefined;
          const payload: Record<string, any> = {
            diretoria_id: info?.diretoria_id || finalSourceDirId,
            gerencia_id: restoredGerId,
            status: info?.status || "aprovado",
            tipo_origem: "NATIVO",
            diretoria_origem_id: null,
            diretoria_destino_id: null,
            ...(cleanObs !== undefined ? { observacao: cleanObs || null } : {}),
            updated_at: new Date().toISOString(),
          };
          try {
            const { error } = await supabase.from("solicitacoes").update(payload).eq("id", sId);
            if (error && isMissingOriginColumnError(error)) {
              await supabase.from("solicitacoes").update(stripOriginColumns(payload)).eq("id", sId);
            }
          } catch (e) {
            console.warn("Aviso ao restaurar item individual no Supabase:", e);
          }
        })
      );
    } else {
      for (let i = 0; i < idsParaReverter.length; i += 100) {
        const chunk = idsParaReverter.slice(i, i + 100);
        try {
          await supabase
            .from("solicitacoes")
            .delete()
            .in("id", chunk);
        } catch (errSupabase) {
          console.warn("Erro ao deletar lote de solicitacoes sem custo no Supabase:", errSupabase);
        }
      }
    }
    totalRestaurados = Math.max(totalRestaurados, idsParaReverter.length);

    // Se houve clonagem para múltiplas diretorias com custo financeiro, remove cópias extras
    if (incluirCustoFinanceiro && targetDirIds.length > 1) {
      const extraDirs = targetDirIds.slice(1);
      for (const extraDir of extraDirs) {
        try {
          await supabase
            .from("solicitacoes")
            .delete()
            .eq("diretoria_id", extraDir)
            .ilike("observacao", `%[Transferido da Diretoria ${origemSigla || ""}%`);
        } catch (e) {
          console.warn("Erro ao limpar clones de diretorias extras no Supabase:", e);
        }
      }
    }
  }

  await Promise.all([
    logId
      ? deleteLogAtividade(logId).catch((e) => console.warn("Aviso ao marcar log original como excluído:", e))
      : Promise.resolve(),
    registrarLogAtividade("DESFAZER", "solicitacoes", logId || "manual", {
      acao: "desfazer_transferencia_aquisicao",
      log_original_id: logId,
      categorias,
      solicitacao_ids: idsParaReverter,
      sourceDiretoriaId: finalSourceDirId,
      targetDiretoriaIds,
      count: totalRestaurados,
    }).catch((e) => console.warn("Erro ao registrar log de desfazer:", e)),
  ]);

  return { count: totalRestaurados, restoredToDiretoria: finalSourceDirId };
}

export async function updateAquisicaoCategoriaBulk(params: {
  sourceCategories?: string[];
  itemIds?: string[];
  codigos?: number[];
  targetCategoria: string;
}): Promise<{ catalogUpdated: number; solicitacoesUpdated: number }> {
  const targetCategoria = String(params.targetCategoria || "").trim();
  if (!targetCategoria) {
    throw new Error("Informe a nova categoria de destino.");
  }

  const sourceSet = new Set(
    (params.sourceCategories || []).map((c) => String(c || "").trim()).filter(Boolean)
  );
  const idSet = new Set((params.itemIds || []).map((id) => String(id).trim()).filter(Boolean));
  const codigoSet = new Set(
    (params.codigos || []).map((c) => Number(c)).filter((c) => !Number.isNaN(c) && c > 0)
  );

  if (sourceSet.size === 0 && idSet.size === 0 && codigoSet.size === 0) {
    throw new Error("Selecione ao menos uma categoria ou item para alterar.");
  }

  let catalogUpdated = 0;
  let solicitacoesUpdated = 0;

  if (gs.isGoogleSheetsActive()) {
    const [allCatalog, allSols] = await Promise.all([
      gs.gsGetItensCatalogo().catch(() => []),
      gs.gsGetSolicitacoes({}).catch(() => []),
    ]);

    const matchedCatalog = (allCatalog || []).filter((item: any) => {
      if (idSet.size > 0 && item?.id && idSet.has(String(item.id))) return true;
      if (codigoSet.size > 0 && item?.codigo && codigoSet.has(Number(item.codigo))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(item?.categoria || "").trim())) return true;
      return false;
    });

    const matchedItemIds = new Set<string>(matchedCatalog.map((i: any) => String(i.id || "")).filter(Boolean));
    const matchedCodigos = new Set<number>(matchedCatalog.map((i: any) => Number(i.codigo)).filter((c: number) => !Number.isNaN(c) && c > 0));

    const matchedSols = (allSols || []).filter((sol: any) => {
      if (sol?.item_id && (idSet.has(String(sol.item_id)) || matchedItemIds.has(String(sol.item_id)))) return true;
      if (sol?.codigo && (codigoSet.has(Number(sol.codigo)) || matchedCodigos.has(Number(sol.codigo)))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(sol?.categoria || "").trim())) return true;
      return false;
    });

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (matchedCatalog.length > 0) {
      ops.push(
        gs.gsUpdateItensCatalogoBulk(
          matchedCatalog.map((i: any) => ({ id: i.id, codigo: i.codigo, categoria: targetCategoria, updated_at: now }))
        )
      );
      catalogUpdated = matchedCatalog.length;
    }

    if (matchedSols.length > 0) {
      ops.push(
        gs.gsUpdateSolicitacoesBulkData(
          matchedSols.map((s: any) => ({ id: s.id, categoria: targetCategoria, updated_at: now }))
        )
      );
      solicitacoesUpdated = matchedSols.length;
    }

    await Promise.all(ops);
  } else {
    const { data: allCatalog } = await supabase
      .from("itens_catalogo")
      .select("id, codigo, categoria");

    const matchedCatalog = (allCatalog || []).filter((item: any) => {
      if (idSet.size > 0 && item?.id && idSet.has(String(item.id))) return true;
      if (codigoSet.size > 0 && item?.codigo && codigoSet.has(Number(item.codigo))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(item?.categoria || "").trim())) return true;
      return false;
    });

    const matchedItemIds = matchedCatalog.map((i: any) => String(i.id)).filter(Boolean);
    const matchedCodigos = matchedCatalog.map((i: any) => Number(i.codigo)).filter((c) => !Number.isNaN(c) && c > 0);

    if (matchedItemIds.length > 0) {
      for (let i = 0; i < matchedItemIds.length; i += 200) {
        const chunk = matchedItemIds.slice(i, i + 200);
        const { error } = await supabase
          .from("itens_catalogo")
          .update({ categoria: targetCategoria })
          .in("id", chunk);
        if (error) throw error;
      }
      catalogUpdated = matchedItemIds.length;
    }

    const allSolsToUpdate = new Set<string>();
    const allItemIdsForSols = Array.from(new Set([...Array.from(idSet), ...matchedItemIds]));
    const allCodigosForSols = Array.from(new Set([...Array.from(codigoSet), ...matchedCodigos]));

    if (allItemIdsForSols.length > 0) {
      for (let i = 0; i < allItemIdsForSols.length; i += 200) {
        const chunk = allItemIdsForSols.slice(i, i + 200);
        const { data } = await supabase.from("solicitacoes").select("id").in("item_id", chunk);
        (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
      }
    }

    if (allCodigosForSols.length > 0) {
      for (let i = 0; i < allCodigosForSols.length; i += 200) {
        const chunk = allCodigosForSols.slice(i, i + 200);
        const { data } = await supabase.from("solicitacoes").select("id").in("codigo", chunk);
        (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
      }
    }

    if (sourceSet.size > 0) {
      const { data } = await supabase
        .from("solicitacoes")
        .select("id")
        .in("categoria", Array.from(sourceSet));
      (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
    }

    const solIds = Array.from(allSolsToUpdate);
    if (solIds.length > 0) {
      const now = new Date().toISOString();
      for (let i = 0; i < solIds.length; i += 200) {
        const chunk = solIds.slice(i, i + 200);
        const { error } = await supabase
          .from("solicitacoes")
          .update({ categoria: targetCategoria, updated_at: now })
          .in("id", chunk);
        if (error) throw error;
      }
      solicitacoesUpdated = solIds.length;
    }

    if (sourceSet.size > 0) {
      try {
        const { data: existingTargetRule } = await supabase
          .from("categoria_diretoria_orcamentaria")
          .select("id")
          .eq("categoria", targetCategoria)
          .maybeSingle();

        if (!existingTargetRule) {
          const { data: sourceRules } = await supabase
            .from("categoria_diretoria_orcamentaria")
            .select("id")
            .in("categoria", Array.from(sourceSet))
            .limit(1);

          if (sourceRules && sourceRules.length > 0) {
            await supabase
              .from("categoria_diretoria_orcamentaria")
              .update({ categoria: targetCategoria })
              .eq("id", sourceRules[0].id);
          }
        }
      } catch (ruleErr) {
        console.warn("Aviso ao atualizar regra orçamentária da categoria:", ruleErr);
      }
    }
  }

  memoryCatalogList = null;
  memoryCatalogById.clear();
  memoryCatalogByCode.clear();

  await registrarLogAtividade("EDITAR", "itens_catalogo", targetCategoria, {
    acao: "padronizar_categoria_aquisicao",
    sourceCategories: Array.from(sourceSet),
    targetCategoria,
    catalogUpdated,
    solicitacoesUpdated,
  }).catch((e) => console.warn("Erro ao registrar log de categoria aquisição:", e));

  return { catalogUpdated, solicitacoesUpdated };
}

export async function updateServicosCategoriaBulk(params: {
  scope: "existentes" | "novos";
  sourceCategories?: string[];
  servicoIds?: string[];
  itemNumbers?: number[];
  targetCategoria: string;
}): Promise<{ catalogUpdated: number; servicosUpdated: number }> {
  const targetCategoria = String(params.targetCategoria || "").trim();
  if (!targetCategoria) {
    throw new Error("Informe a nova categoria de destino.");
  }

  const expectNovo = params.scope === "novos";
  const sourceSet = new Set(
    (params.sourceCategories || []).map((c) => String(c || "").trim()).filter(Boolean)
  );
  const idSet = new Set((params.servicoIds || []).map((id) => String(id).trim()).filter(Boolean));
  const itemNumSet = new Set(
    (params.itemNumbers || []).map((n) => Number(n)).filter((n) => !Number.isNaN(n))
  );

  if (sourceSet.size === 0 && idSet.size === 0 && itemNumSet.size === 0) {
    throw new Error("Selecione ao menos uma categoria ou serviço para alterar.");
  }

  let catalogUpdated = 0;
  let servicosUpdated = 0;

  if (gs.isGoogleSheetsActive()) {
    const [allCat, allServs] = await Promise.all([
      gs.gsGetServicosCatalogo().catch(() => []),
      gs.gsGetServicos({}).catch(() => []),
    ]);

    const matchedCatalog = (allCat || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (itemNumSet.size > 0 && s?.item !== undefined && itemNumSet.has(Number(s.item))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.tipo_contratacao ?? s?.tipoContratacao ?? "").trim())) return true;
      return false;
    });

    const matchedItemNums = new Set<number>(
      matchedCatalog.map((s: any) => Number(s.item)).filter((n: number) => !Number.isNaN(n))
    );

    const matchedServs = (allServs || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (s?.item !== undefined && (itemNumSet.has(Number(s.item)) || matchedItemNums.has(Number(s.item)))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.tipo_contratacao ?? s?.tipoContratacao ?? "").trim())) return true;
      return false;
    });

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (matchedCatalog.length > 0) {
      ops.push(
        gs.gsUpdateServicosCatalogoBulk(
          matchedCatalog.map((s: any) => ({ id: s.id, item: s.item, tipo_contratacao: targetCategoria, updated_at: now }))
        )
      );
      catalogUpdated = matchedCatalog.length;
    }

    if (matchedServs.length > 0) {
      ops.push(
        gs.gsUpdateServicosBulkData(
          matchedServs.map((s: any) => ({ id: s.id, tipo_contratacao: targetCategoria, updated_at: now }))
        )
      );
      servicosUpdated = matchedServs.length;
    }

    await Promise.all(ops);
  } else {
    const [{ data: allCat }, { data: allServs }] = await Promise.all([
      supabase.from("servicos_catalogo").select("id, item, tipo_contratacao"),
      supabase.from("servicos").select("id, item, tipo_contratacao"),
    ]);

    const matchedCatalog = (allCat || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (itemNumSet.size > 0 && s?.item !== undefined && itemNumSet.has(Number(s.item))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.tipo_contratacao || "").trim())) return true;
      return false;
    });

    const matchedCatIds = matchedCatalog.map((s: any) => String(s.id)).filter(Boolean);
    const matchedItemNums = new Set<number>(
      matchedCatalog.map((s: any) => Number(s.item)).filter((n: number) => !Number.isNaN(n))
    );

    if (matchedCatIds.length > 0) {
      for (let i = 0; i < matchedCatIds.length; i += 200) {
        const chunk = matchedCatIds.slice(i, i + 200);
        const { error } = await supabase
          .from("servicos_catalogo")
          .update({ tipo_contratacao: targetCategoria })
          .in("id", chunk);
        if (error) throw error;
      }
      catalogUpdated = matchedCatIds.length;
    }

    const matchedServIds = (allServs || [])
      .filter((s: any) => {
        if (isNovoServicoRecord(s) !== expectNovo) return false;
        if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
        if (s?.item !== undefined && (itemNumSet.has(Number(s.item)) || matchedItemNums.has(Number(s.item)))) return true;
        if (sourceSet.size > 0 && sourceSet.has(String(s?.tipo_contratacao || "").trim())) return true;
        return false;
      })
      .map((s: any) => String(s.id))
      .filter(Boolean);

    if (matchedServIds.length > 0) {
      const now = new Date().toISOString();
      for (let i = 0; i < matchedServIds.length; i += 200) {
        const chunk = matchedServIds.slice(i, i + 200);
        const { error } = await supabase
          .from("servicos")
          .update({ tipo_contratacao: targetCategoria, updated_at: now })
          .in("id", chunk);
        if (error) throw error;
      }
      servicosUpdated = matchedServIds.length;
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
    localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
  }

  await registrarLogAtividade("EDITAR", "servicos_catalogo", targetCategoria, {
    acao: "padronizar_categoria_servicos",
    scope: params.scope,
    sourceCategories: Array.from(sourceSet),
    targetCategoria,
    catalogUpdated,
    servicosUpdated,
  }).catch((e) => console.warn("Erro ao registrar log de categoria serviços:", e));

  return { catalogUpdated, servicosUpdated };
}

export async function updateAquisicaoUnidadeBulk(params: {
  sourceUnidades?: string[];
  itemIds?: string[];
  codigos?: number[];
  targetUnidade: string;
}): Promise<{ catalogUpdated: number; solicitacoesUpdated: number }> {
  const targetUnidade = String(params.targetUnidade || "").trim();
  if (!targetUnidade) {
    throw new Error("Informe a nova unidade de destino.");
  }

  const sourceSet = new Set(
    (params.sourceUnidades || []).map((u) => String(u || "").trim()).filter(Boolean)
  );
  const idSet = new Set((params.itemIds || []).map((id) => String(id).trim()).filter(Boolean));
  const codigoSet = new Set(
    (params.codigos || []).map((c) => Number(c)).filter((c) => !Number.isNaN(c) && c > 0)
  );

  if (sourceSet.size === 0 && idSet.size === 0 && codigoSet.size === 0) {
    throw new Error("Selecione ao menos uma unidade ou item para alterar.");
  }

  let catalogUpdated = 0;
  let solicitacoesUpdated = 0;

  if (gs.isGoogleSheetsActive()) {
    const [allCatalog, allSols] = await Promise.all([
      gs.gsGetItensCatalogo().catch(() => []),
      gs.gsGetSolicitacoes({}).catch(() => []),
    ]);

    const matchedCatalog = (allCatalog || []).filter((item: any) => {
      if (idSet.size > 0 && item?.id && idSet.has(String(item.id))) return true;
      if (codigoSet.size > 0 && item?.codigo && codigoSet.has(Number(item.codigo))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(item?.unidade || "").trim())) return true;
      return false;
    });

    const matchedItemIds = new Set<string>(matchedCatalog.map((i: any) => String(i.id || "")).filter(Boolean));
    const matchedCodigos = new Set<number>(matchedCatalog.map((i: any) => Number(i.codigo)).filter((c: number) => !Number.isNaN(c) && c > 0));

    const matchedSols = (allSols || []).filter((sol: any) => {
      if (sol?.item_id && (idSet.has(String(sol.item_id)) || matchedItemIds.has(String(sol.item_id)))) return true;
      if (sol?.codigo && (codigoSet.has(Number(sol.codigo)) || matchedCodigos.has(Number(sol.codigo)))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(sol?.unidade || "").trim())) return true;
      return false;
    });

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (matchedCatalog.length > 0) {
      ops.push(
        gs.gsUpdateItensCatalogoBulk(
          matchedCatalog.map((i: any) => ({ id: i.id, codigo: i.codigo, unidade: targetUnidade, updated_at: now }))
        )
      );
      catalogUpdated = matchedCatalog.length;
    }

    if (matchedSols.length > 0) {
      ops.push(
        gs.gsUpdateSolicitacoesBulkData(
          matchedSols.map((s: any) => ({ id: s.id, unidade: targetUnidade, updated_at: now }))
        )
      );
      solicitacoesUpdated = matchedSols.length;
    }

    await Promise.all(ops);
  } else {
    const { data: allCatalog } = await supabase
      .from("itens_catalogo")
      .select("id, codigo, unidade");

    const matchedCatalog = (allCatalog || []).filter((item: any) => {
      if (idSet.size > 0 && item?.id && idSet.has(String(item.id))) return true;
      if (codigoSet.size > 0 && item?.codigo && codigoSet.has(Number(item.codigo))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(item?.unidade || "").trim())) return true;
      return false;
    });

    const matchedItemIds = matchedCatalog.map((i: any) => String(i.id)).filter(Boolean);
    const matchedCodigos = matchedCatalog.map((i: any) => Number(i.codigo)).filter((c) => !Number.isNaN(c) && c > 0);

    if (matchedItemIds.length > 0) {
      for (let i = 0; i < matchedItemIds.length; i += 200) {
        const chunk = matchedItemIds.slice(i, i + 200);
        const { error } = await supabase
          .from("itens_catalogo")
          .update({ unidade: targetUnidade })
          .in("id", chunk);
        if (error) throw error;
      }
      catalogUpdated = matchedItemIds.length;
    }

    const allSolsToUpdate = new Set<string>();
    const allItemIdsForSols = Array.from(new Set([...Array.from(idSet), ...matchedItemIds]));
    const allCodigosForSols = Array.from(new Set([...Array.from(codigoSet), ...matchedCodigos]));

    if (allItemIdsForSols.length > 0) {
      for (let i = 0; i < allItemIdsForSols.length; i += 200) {
        const chunk = allItemIdsForSols.slice(i, i + 200);
        const { data } = await supabase.from("solicitacoes").select("id").in("item_id", chunk);
        (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
      }
    }

    if (allCodigosForSols.length > 0) {
      for (let i = 0; i < allCodigosForSols.length; i += 200) {
        const chunk = allCodigosForSols.slice(i, i + 200);
        const { data } = await supabase.from("solicitacoes").select("id").in("codigo", chunk);
        (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
      }
    }

    if (sourceSet.size > 0) {
      const { data } = await supabase
        .from("solicitacoes")
        .select("id")
        .in("unidade", Array.from(sourceSet));
      (data || []).forEach((r: any) => r?.id && allSolsToUpdate.add(String(r.id)));
    }

    const solIds = Array.from(allSolsToUpdate);
    if (solIds.length > 0) {
      const now = new Date().toISOString();
      for (let i = 0; i < solIds.length; i += 200) {
        const chunk = solIds.slice(i, i + 200);
        const { error } = await supabase
          .from("solicitacoes")
          .update({ unidade: targetUnidade, updated_at: now })
          .in("id", chunk);
        if (error) throw error;
      }
      solicitacoesUpdated = solIds.length;
    }
  }

  memoryCatalogList = null;
  memoryCatalogById.clear();
  memoryCatalogByCode.clear();

  await registrarLogAtividade("EDITAR", "itens_catalogo", targetUnidade, {
    acao: "padronizar_unidade_aquisicao",
    sourceUnidades: Array.from(sourceSet),
    targetUnidade,
    catalogUpdated,
    solicitacoesUpdated,
  }).catch((e) => console.warn("Erro ao registrar log de unidade aquisição:", e));

  return { catalogUpdated, solicitacoesUpdated };
}

export async function updateServicosUnidadeBulk(params: {
  scope: "existentes" | "novos";
  sourceUnidades?: string[];
  servicoIds?: string[];
  itemNumbers?: number[];
  targetUnidade: string;
}): Promise<{ catalogUpdated: number; servicosUpdated: number }> {
  const targetUnidade = String(params.targetUnidade || "").trim();
  if (!targetUnidade) {
    throw new Error("Informe a nova unidade de destino.");
  }

  const expectNovo = params.scope === "novos";
  const sourceSet = new Set(
    (params.sourceUnidades || []).map((u) => String(u || "").trim()).filter(Boolean)
  );
  const idSet = new Set((params.servicoIds || []).map((id) => String(id).trim()).filter(Boolean));
  const itemNumSet = new Set(
    (params.itemNumbers || []).map((n) => Number(n)).filter((n) => !Number.isNaN(n))
  );

  if (sourceSet.size === 0 && idSet.size === 0 && itemNumSet.size === 0) {
    throw new Error("Selecione ao menos uma unidade ou serviço para alterar.");
  }

  let catalogUpdated = 0;
  let servicosUpdated = 0;

  if (gs.isGoogleSheetsActive()) {
    const [allCat, allServs] = await Promise.all([
      gs.gsGetServicosCatalogo().catch(() => []),
      gs.gsGetServicos({}).catch(() => []),
    ]);

    const matchedCatalog = (allCat || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (itemNumSet.size > 0 && s?.item !== undefined && itemNumSet.has(Number(s.item))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.unidade_demandante ?? s?.unidadeDemandante ?? "").trim())) return true;
      return false;
    });

    const matchedItemNums = new Set<number>(
      matchedCatalog.map((s: any) => Number(s.item)).filter((n: number) => !Number.isNaN(n))
    );

    const matchedServs = (allServs || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (s?.item !== undefined && (itemNumSet.has(Number(s.item)) || matchedItemNums.has(Number(s.item)))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.unidade_demandante ?? s?.unidadeDemandante ?? "").trim())) return true;
      return false;
    });

    const now = new Date().toISOString();
    const ops: Promise<any>[] = [];

    if (matchedCatalog.length > 0) {
      ops.push(
        gs.gsUpdateServicosCatalogoBulk(
          matchedCatalog.map((s: any) => ({ id: s.id, item: s.item, unidade_demandante: targetUnidade, updated_at: now }))
        )
      );
      catalogUpdated = matchedCatalog.length;
    }

    if (matchedServs.length > 0) {
      ops.push(
        gs.gsUpdateServicosBulkData(
          matchedServs.map((s: any) => ({ id: s.id, unidade_demandante: targetUnidade, updated_at: now }))
        )
      );
      servicosUpdated = matchedServs.length;
    }

    await Promise.all(ops);
  } else {
    const [{ data: allCat }, { data: allServs }] = await Promise.all([
      supabase.from("servicos_catalogo").select("id, item, tipo_contratacao, unidade_demandante"),
      supabase.from("servicos").select("id, item, tipo_contratacao, unidade_demandante"),
    ]);

    const matchedCatalog = (allCat || []).filter((s: any) => {
      if (isNovoServicoRecord(s) !== expectNovo) return false;
      if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
      if (itemNumSet.size > 0 && s?.item !== undefined && itemNumSet.has(Number(s.item))) return true;
      if (sourceSet.size > 0 && sourceSet.has(String(s?.unidade_demandante || "").trim())) return true;
      return false;
    });

    const matchedCatIds = matchedCatalog.map((s: any) => String(s.id)).filter(Boolean);
    const matchedItemNums = new Set<number>(
      matchedCatalog.map((s: any) => Number(s.item)).filter((n: number) => !Number.isNaN(n))
    );

    if (matchedCatIds.length > 0) {
      for (let i = 0; i < matchedCatIds.length; i += 200) {
        const chunk = matchedCatIds.slice(i, i + 200);
        const { error } = await supabase
          .from("servicos_catalogo")
          .update({ unidade_demandante: targetUnidade })
          .in("id", chunk);
        if (error) throw error;
      }
      catalogUpdated = matchedCatIds.length;
    }

    const matchedServIds = (allServs || [])
      .filter((s: any) => {
        if (isNovoServicoRecord(s) !== expectNovo) return false;
        if (idSet.size > 0 && s?.id && idSet.has(String(s.id))) return true;
        if (s?.item !== undefined && (itemNumSet.has(Number(s.item)) || matchedItemNums.has(Number(s.item)))) return true;
        if (sourceSet.size > 0 && sourceSet.has(String(s?.unidade_demandante || "").trim())) return true;
        return false;
      })
      .map((s: any) => String(s.id))
      .filter(Boolean);

    if (matchedServIds.length > 0) {
      const now = new Date().toISOString();
      for (let i = 0; i < matchedServIds.length; i += 200) {
        const chunk = matchedServIds.slice(i, i + 200);
        const { error } = await supabase
          .from("servicos")
          .update({ unidade_demandante: targetUnidade, updated_at: now })
          .in("id", chunk);
        if (error) throw error;
      }
      servicosUpdated = matchedServIds.length;
    }
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("servicos_catalogo_updated"));
    localStorage.setItem("servicos_catalogo_last_updated", Date.now().toString());
  }

  await registrarLogAtividade("EDITAR", "servicos_catalogo", targetUnidade, {
    acao: "padronizar_unidade_servicos",
    scope: params.scope,
    sourceUnidades: Array.from(sourceSet),
    targetUnidade,
    catalogUpdated,
    servicosUpdated,
  }).catch((e) => console.warn("Erro ao registrar log de unidade serviços:", e));

  return { catalogUpdated, servicosUpdated };
}

export interface CustomCategoriaItem {
  nome: string;
  modulo: "aquisicao" | "servicos_existentes" | "novos_servicos";
  atributo: "categorias" | "unidades";
}

const CUSTOM_CATEGORIAS_STORAGE_KEY = "pac_categorias_personalizadas";

function readCustomCategoriasStorage(): CustomCategoriaItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOM_CATEGORIAS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCustomCategoriasStorage(items: CustomCategoriaItem[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CUSTOM_CATEGORIAS_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export async function getCategoriasPersonalizadas(): Promise<CustomCategoriaItem[]> {
  const fromStorage = readCustomCategoriasStorage();
  const merged = new Map<string, CustomCategoriaItem>();

  const addItem = (item: CustomCategoriaItem) => {
    const nome = String(item.nome || "").trim();
    if (!nome) return;
    const key = `${item.modulo}:${item.atributo}:${nome.toUpperCase()}`;
    if (!merged.has(key)) {
      merged.set(key, {
        nome,
        modulo: item.modulo || "aquisicao",
        atributo: item.atributo || "categorias",
      });
    }
  };

  fromStorage.forEach(addItem);

  if (!gs.isGoogleSheetsActive()) {
    try {
      const { data, error } = await supabase
        .from("categoria_item")
        .select("nome, descricao, ativa")
        .eq("ativa", true);

      if (!error && Array.isArray(data)) {
        data.forEach((row: any) => {
          let modulo: CustomCategoriaItem["modulo"] = "aquisicao";
          let atributo: CustomCategoriaItem["atributo"] = "categorias";
          if (row.descricao) {
            try {
              const meta = JSON.parse(row.descricao);
              if (meta?.modulo === "servicos_existentes" || meta?.modulo === "novos_servicos" || meta?.modulo === "aquisicao") {
                modulo = meta.modulo;
              }
              if (meta?.atributo === "unidades" || meta?.atributo === "categorias") {
                atributo = meta.atributo;
              }
            } catch {
              // ignore plain text descriptions
            }
          }
          addItem({ nome: String(row.nome || ""), modulo, atributo });
        });
      }
    } catch (err) {
      console.warn("Aviso ao consultar categoria_item:", err);
    }
  }

  return Array.from(merged.values());
}

export async function cadastrarCategoriaPersonalizada(params: {
  nome: string;
  modulo: "aquisicao" | "servicos_existentes" | "novos_servicos";
  atributo: "categorias" | "unidades";
}): Promise<CustomCategoriaItem> {
  const nome = String(params.nome || "").trim();
  if (!nome) {
    throw new Error("Informe o nome da categoria.");
  }

  const novoItem: CustomCategoriaItem = {
    nome,
    modulo: params.modulo,
    atributo: params.atributo,
  };

  const current = readCustomCategoriasStorage();
  const existsInStorage = current.some(
    (c) =>
      c.modulo === novoItem.modulo &&
      c.atributo === novoItem.atributo &&
      c.nome.trim().toUpperCase() === nome.toUpperCase()
  );
  if (!existsInStorage) {
    writeCustomCategoriasStorage([...current, novoItem]);
  }

  if (!gs.isGoogleSheetsActive()) {
    try {
      const { error } = await supabase
        .from("categoria_item")
        .upsert(
          [
            {
              nome,
              descricao: JSON.stringify({ modulo: novoItem.modulo, atributo: novoItem.atributo }),
              ativa: true,
            },
          ],
          { onConflict: "nome" }
        );
      if (error) {
        console.warn("Aviso ao salvar em categoria_item:", error);
      }
    } catch (err) {
      console.warn("Aviso ao persistir categoria_item:", err);
    }
  }

  await registrarLogAtividade("CRIAR", "categoria_item", nome, {
    acao: "cadastrar_categoria",
    modulo: novoItem.modulo,
    atributo: novoItem.atributo,
    nome,
  }).catch((e) => console.warn("Erro ao registrar log de cadastro de categoria:", e));

  return novoItem;
}

export async function desfazerTransferenciaServicos(params: {
  logId?: string;
  contratos?: string[];
  sourceDiretoriaId?: string;
  targetDiretoriaIds?: string[];
  incluirCustoFinanceiro?: boolean;
  origemSigla?: string;
  servicoIds?: string[];
  servicosOrigemInfo?: any[];
}): Promise<{ count: number; restoredToDiretoria: string }> {
  const { logId } = params;
  let {
    contratos,
    sourceDiretoriaId,
    targetDiretoriaIds,
    incluirCustoFinanceiro = true,
    origemSigla,
    servicoIds,
  } = params;

  let logServicosOrigemInfo: any[] = Array.isArray(params.servicosOrigemInfo) ? params.servicosOrigemInfo : [];

  if (logId) {
    if (typeof window !== "undefined") {
      try {
        const cached = JSON.parse(localStorage.getItem("pac_transferencias_desfeitas_ids") || "[]");
        if (!cached.includes(String(logId))) {
          cached.push(String(logId));
          localStorage.setItem("pac_transferencias_desfeitas_ids", JSON.stringify(cached));
        }
      } catch (e) {
        console.warn("Aviso ao salvar transferencia desfeita no storage:", e);
      }
    }

    const precisaBuscarLog =
      !servicoIds ||
      servicoIds.length === 0 ||
      !sourceDiretoriaId ||
      (incluirCustoFinanceiro && logServicosOrigemInfo.length === 0);

    if (precisaBuscarLog) {
      try {
        const logs = await getLogsAtividades();
        let logRow = (logs || []).find((l: any) => String(l.id) === String(logId));
        if (!logRow) {
          const lixeira = await getLixeiraLogsAtividades().catch(() => []);
          logRow = (lixeira || []).find((l: any) => String(l.id) === String(logId));
        }
        if (logRow) {
          let det: any = {};
          if (typeof logRow.detalhes === "string") {
            try { det = JSON.parse(logRow.detalhes); } catch { det = {}; }
          } else if (typeof logRow.detalhes === "object" && logRow.detalhes) {
            det = logRow.detalhes;
          }

          if (!contratos && det.contratos) contratos = det.contratos;
          if (!sourceDiretoriaId && det.sourceDiretoriaId) sourceDiretoriaId = det.sourceDiretoriaId;
          if (!targetDiretoriaIds && det.targetDiretoriaIds) targetDiretoriaIds = det.targetDiretoriaIds;
          if (!origemSigla && (det.origemSigla || det.sourceDiretoriaSigla)) origemSigla = det.origemSigla || det.sourceDiretoriaSigla;
          if (det.incluirCustoFinanceiro !== undefined) incluirCustoFinanceiro = det.incluirCustoFinanceiro;
          if (!servicoIds && det.servico_ids) servicoIds = det.servico_ids;
          if (logServicosOrigemInfo.length === 0 && Array.isArray(det.servicos_origem_info)) {
            logServicosOrigemInfo = det.servicos_origem_info;
          }
        }
      } catch (e) {
        console.warn("Erro ao buscar log original de serviços:", e);
      }
    }
  }

  const targetDirIds = (targetDiretoriaIds && targetDiretoriaIds.length > 0)
    ? targetDiretoriaIds
    : [];

  const [todasDiretorias, todasGerencias] = await Promise.all([
    getDiretorias(),
    getTodasGerencias(),
  ]);

  if (!sourceDiretoriaId && origemSigla) {
    const dFound = (todasDiretorias || []).find((d: any) =>
      String(d.sigla).toUpperCase() === String(origemSigla).toUpperCase()
    );
    if (dFound?.id) sourceDiretoriaId = String(dFound.id);
  }
  if (!sourceDiretoriaId && todasDiretorias && todasDiretorias.length > 0) {
    sourceDiretoriaId = String(todasDiretorias[0].id);
  }

  const dirOrigemObj = (todasDiretorias || []).find((d: any) =>
    String(d.id) === String(sourceDiretoriaId) ||
    String(d.sigla).toUpperCase() === String(sourceDiretoriaId).toUpperCase() ||
    (origemSigla && String(d.sigla).toUpperCase() === String(origemSigla).toUpperCase())
  );
  const finalSourceDirId = dirOrigemObj?.id ? String(dirOrigemObj.id) : String(sourceDiretoriaId || "");

  const gersOrigem = (todasGerencias || []).filter((g: any) =>
    String(g.diretoria_id) === String(finalSourceDirId) ||
    (dirOrigemObj?.id && String(g.diretoria_id) === String(dirOrigemObj.id))
  );
  const gerenciaOrigemId = String(gersOrigem[0]?.id || todasGerencias[0]?.id || "");

  let totalRestaurados = 0;
  const idsParaReverterSet = new Set<string>();

  // 1. Se recebemos servicoIds explícitos no log ou parâmetros:
  // Usa ESTRITAMENTE esses IDs para não varrer contratos alheios!
  if (servicoIds && servicoIds.length > 0) {
    servicoIds.forEach(id => idsParaReverterSet.add(String(id)));
  }

  // 2. Se NÃO temos servicoIds (somente em logs legados antigos):
  // Faz busca cuidadosa no destino exigindo a tag explícita de transferência
  if (idsParaReverterSet.size === 0) {
    const contratosSet = new Set((contratos || []).map(c => String(c).trim().toLowerCase()));

    if (gs.isGoogleSheetsActive() && targetDirIds.length > 0) {
      const destLists = await Promise.all(
        targetDirIds.map(tDirId => gs.gsGetServicos({ diretoria_id: tDirId }).catch(() => []))
      );
      destLists.forEach((destServs: any[]) => {
        (destServs || []).forEach((s: any) => {
          const sContrato = String(s.contrato || "").trim().toLowerCase();
          const sObs = String(s.observacao || "");
          const matchContrato = sContrato && contratosSet.has(sContrato);
          const matchObs = sObs.includes("[Transferido da Diretoria") ||
            (origemSigla ? sObs.includes(`[Transferido da Diretoria ${origemSigla}]`) : false);
          if (matchObs && matchContrato) {
            idsParaReverterSet.add(String(s.id));
          }
        });
      });
    } else if (targetDirIds.length > 0) {
      for (const tDirId of targetDirIds) {
        try {
          const { data: servsDest } = await supabase
            .from("servicos")
            .select("id, contrato, observacao")
            .eq("diretoria_id", tDirId);

          (servsDest || []).forEach((s: any) => {
            const sContrato = String(s.contrato || "").trim().toLowerCase();
            const sObs = String(s.observacao || "");
            const matchContrato = sContrato && contratosSet.has(sContrato);
            const matchObs = sObs.includes("[Transferido da Diretoria") ||
              (origemSigla ? sObs.includes(`[Transferido da Diretoria ${origemSigla}]`) : false);

            if (matchObs && matchContrato) {
              idsParaReverterSet.add(String(s.id));
            }
          });
        } catch (e) {
          console.warn("Aviso ao buscar servicos do destino no Supabase:", e);
        }
      }
    }
  }

  const idsParaReverter = Array.from(idsParaReverterSet).filter(Boolean);

  // SUPORTE AO GOOGLE SHEETS
  if (gs.isGoogleSheetsActive()) {
    const ops: Promise<any>[] = [];

    if (idsParaReverter.length > 0) {
      if (incluirCustoFinanceiro) {
        const now = new Date().toISOString();
        if (logServicosOrigemInfo && logServicosOrigemInfo.length > 0) {
          const infoMap = new Map(logServicosOrigemInfo.map((i: any) => [String(i.id), i]));
          const bulkUpdates = idsParaReverter.map((sId: string) => {
            const info = infoMap.get(String(sId));
            return {
              id: sId,
              gerencia_id: info?.gerencia_id || gerenciaOrigemId,
              diretoria_id: info?.diretoria_id || finalSourceDirId,
              status: info?.status || "aprovado",
              updated_at: now,
            };
          });
          ops.push(gs.gsUpdateServicosBulkData(bulkUpdates));
        } else {
          const bulkUpdates = idsParaReverter.map((sId: string) => ({
            id: sId,
            gerencia_id: gerenciaOrigemId,
            diretoria_id: finalSourceDirId,
            status: "aprovado",
            updated_at: now,
          }));
          ops.push(gs.gsUpdateServicosBulkData(bulkUpdates));
        }
      } else {
        ops.push(gs.gsDeleteServicosBulk(idsParaReverter));
      }
      totalRestaurados = idsParaReverter.length;
    }

    if (logId) {
      ops.push(
        deleteLogAtividade(logId).catch((e) => {
          console.warn("Aviso ao marcar log original de serviços como excluído:", e);
        })
      );
    }

    ops.push(
      registrarLogAtividade("DESFAZER", "servicos", logId || "manual", {
        acao: "desfazer_transferencia_servicos",
        log_original_id: logId,
        contratos,
        servico_ids: idsParaReverter,
        sourceDiretoriaId: finalSourceDirId,
        targetDiretoriaIds,
        count: totalRestaurados,
      }).catch((e) => {
        console.warn("Erro ao registrar log de desfazer servicos:", e);
      })
    );

    await Promise.all(ops);

    if (idsParaReverter.length > 0) {
      void (async () => {
        try {
          const allLogs = await getLogsAtividades();
          const idsSet = new Set(idsParaReverter.map(String));
          const companionIds: string[] = [];
          for (const l of (allLogs || [])) {
            if (String(l.id) === String(logId)) continue;
            if (l.acao === "TRANSFERIR" && !l.is_deleted && !l.deleted_at) {
              if (l.registro_id && idsSet.has(String(l.registro_id))) {
                companionIds.push(String(l.id));
              } else {
                let d: any = {};
                try {
                  d = typeof l.detalhes === "string" ? JSON.parse(l.detalhes) : (l.detalhes || {});
                } catch {
                  d = {};
                }
                if (Array.isArray(d.servico_ids) && d.servico_ids.some((sId: any) => idsSet.has(String(sId)))) {
                  companionIds.push(String(l.id));
                }
              }
            }
          }
          if (companionIds.length > 0) {
            await deleteLogsAtividadeBulk(companionIds).catch(() => {});
          }
        } catch {
          // ignore background cleanup error
        }
      })();
    }

    return { count: totalRestaurados, restoredToDiretoria: finalSourceDirId };
  }

  // SUPORTE AO SUPABASE
  if (idsParaReverter.length > 0) {
    if (incluirCustoFinanceiro) {
      if (logServicosOrigemInfo && logServicosOrigemInfo.length > 0) {
        const infoMap = new Map(logServicosOrigemInfo.map((i: any) => [String(i.id), i]));
        await Promise.all(
          idsParaReverter.map(async (sId) => {
            const info = infoMap.get(String(sId));
            try {
              await supabase
                .from("servicos")
                .update({
                  diretoria_id: info?.diretoria_id || finalSourceDirId,
                  gerencia_id: info?.gerencia_id || gerenciaOrigemId,
                  status: info?.status || "aprovado",
                  updated_at: new Date().toISOString(),
                })
                .eq("id", sId);
            } catch (e) {
              console.warn("Aviso ao restaurar servico individual no Supabase:", e);
            }
          })
        );
      } else {
        for (let i = 0; i < idsParaReverter.length; i += 100) {
          const chunk = idsParaReverter.slice(i, i + 100);
          try {
            await supabase
              .from("servicos")
              .update({
                diretoria_id: finalSourceDirId,
                status: "aprovado",
                updated_at: new Date().toISOString(),
              })
              .in("id", chunk);
          } catch (errSupabase) {
            console.warn("Erro ao atualizar lote de servicos no Supabase:", errSupabase);
          }
        }
      }
    } else {
      for (let i = 0; i < idsParaReverter.length; i += 100) {
        const chunk = idsParaReverter.slice(i, i + 100);
        try {
          await supabase
            .from("servicos")
            .delete()
            .in("id", chunk);
        } catch (errSupabase) {
          console.warn("Erro ao deletar lote de servicos sem custo no Supabase:", errSupabase);
        }
      }
    }
    totalRestaurados = Math.max(totalRestaurados, idsParaReverter.length);

    // Se houve clonagem para múltiplas diretorias com custo financeiro, remove cópias extras
    if (incluirCustoFinanceiro && targetDirIds.length > 1) {
      const extraDirs = targetDirIds.slice(1);
      for (const extraDir of extraDirs) {
        try {
          await supabase
            .from("servicos")
            .delete()
            .eq("diretoria_id", extraDir)
            .ilike("observacao", `%[Transferido da Diretoria ${origemSigla || ""}%`);
        } catch (e) {
          console.warn("Erro ao limpar clones de servicos de diretorias extras no Supabase:", e);
        }
      }
    }
  }

  await Promise.all([
    logId
      ? deleteLogAtividade(logId).catch((e) => console.warn("Aviso ao marcar log original de serviços como excluído:", e))
      : Promise.resolve(),
    registrarLogAtividade("DESFAZER", "servicos", logId || "manual", {
      acao: "desfazer_transferencia_servicos",
      log_original_id: logId,
      contratos,
      servico_ids: idsParaReverter,
      sourceDiretoriaId: finalSourceDirId,
      targetDiretoriaIds,
      count: totalRestaurados,
    }).catch((e) => console.warn("Erro ao registrar log de desfazer servicos:", e)),
  ]);

  return { count: totalRestaurados, restoredToDiretoria: finalSourceDirId };
}
