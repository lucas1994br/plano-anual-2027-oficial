export interface CatalogItemLike {
  id?: string | null;
  codigo?: number | string | null;
  descricao?: string | null;
  categoria?: string | null;
  unidade?: string | null;
  valor_unitario?: number | string | null;
}

export interface LogMaterialMetadata {
  item_id?: string;
  codigo?: number;
  descricao?: string;
  categoria?: string;
}

const PLACEHOLDER_TEXTS = new Set([
  "",
  "diversos",
  "material não especificado",
  "material nao especificado",
  "não identificado",
  "nao identificado",
]);

export function isMeaningfulMaterialText(value?: string | null): boolean {
  if (!value) return false;
  return !PLACEHOLDER_TEXTS.has(String(value).trim().toLowerCase());
}

/**
 * Extrai código numérico de IDs sintéticos no formato "item-12345".
 */
export function extractCodigoFromSyntheticItemId(itemId?: string | null): number {
  if (!itemId) return 0;
  const match = String(itemId).trim().match(/^item-(\d+)$/i);
  if (!match) return 0;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * Constrói mapa `solicitacaoId -> LogMaterialMetadata` a partir dos logs de atividade
 * para recuperar identificação real de registros sem `item_id` ou `codigo` preenchidos.
 */
export function buildMaterialMetadataFromLogs(
  logs: any[] | undefined | null
): Record<string, LogMaterialMetadata> {
  if (!Array.isArray(logs) || logs.length === 0) return {};

  const result: Record<string, LogMaterialMetadata> = {};

  for (const log of logs) {
    if (!log || log.tabela_afetada !== "solicitacoes") continue;
    const regId = String(log.registro_id || "").trim();
    if (!regId || regId.startsWith("BULK")) continue;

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

    const rawCodigo = det.item_codigo ?? det.codigo;
    const codigo = Number(rawCodigo) || 0;
    const item_id = det.item_id ? String(det.item_id).trim() : undefined;
    const descricao = isMeaningfulMaterialText(det.descricao)
      ? String(det.descricao).trim()
      : undefined;
    const categoria = isMeaningfulMaterialText(det.categoria)
      ? String(det.categoria).trim()
      : undefined;

    if (!codigo && !item_id && !descricao && !categoria) continue;

    const existing = result[regId] || {};
    result[regId] = {
      item_id: existing.item_id || item_id,
      codigo: existing.codigo || (codigo > 0 ? codigo : undefined),
      descricao: existing.descricao || descricao,
      categoria: existing.categoria || categoria,
    };
  }

  return result;
}

/**
 * Resolve código, descrição, categoria e unidade de uma solicitação usando todas as fontes
 * reais disponíveis (join `s.item`, catálogo por `item_id` ou `codigo`, ID sintético, logs e dicionário estático).
 */
export function resolveSolicitacaoMaterial(params: {
  solicitacao: any;
  catalogoById?: Map<string, CatalogItemLike>;
  catalogoByCodigo?: Map<number, CatalogItemLike>;
  materialDescriptions?: Record<string, string>;
  logMetadataById?: Record<string, LogMaterialMetadata>;
  defaultCategoria?: string;
}): {
  codigo: number;
  descricao: string;
  categoria: string;
  unidade: string;
  catItem?: CatalogItemLike | null;
} {
  const {
    solicitacao: s,
    catalogoById,
    catalogoByCodigo,
    materialDescriptions,
    logMetadataById,
    defaultCategoria = "MATERIAIS DE CUSTEIO",
  } = params;

  const logMeta = s?.id && logMetadataById ? logMetadataById[String(s.id)] : undefined;

  const itemIdKey = String(s?.item_id || logMeta?.item_id || "").trim().toLowerCase();
  const syntheticCode = extractCodigoFromSyntheticItemId(s?.item_id || logMeta?.item_id);
  const directCode =
    (Number(s?.codigo) > 0 ? Number(s.codigo) : 0) ||
    (Number(s?.item?.codigo) > 0 ? Number(s.item.codigo) : 0) ||
    (Number(logMeta?.codigo) > 0 ? Number(logMeta!.codigo) : 0);
  const initialCode = directCode > 0 ? directCode : syntheticCode;

  const catItem =
    (initialCode > 0 ? catalogoByCodigo?.get(initialCode) : undefined) ||
    (itemIdKey ? catalogoById?.get(itemIdKey) : undefined) ||
    s?.item ||
    null;

  const resolvedCodigo =
    (initialCode > 0 ? initialCode : 0) ||
    (Number(catItem?.codigo) > 0 ? Number(catItem?.codigo) : 0);

  const descFromDict =
    resolvedCodigo > 0 && materialDescriptions
      ? materialDescriptions[String(resolvedCodigo)] || ""
      : "";

  const candidatesDesc = [
    catItem?.descricao,
    s?.descricao,
    s?.item?.descricao,
    descFromDict,
    logMeta?.descricao,
  ];
  const resolvedDesc =
    candidatesDesc.find((d) => isMeaningfulMaterialText(d))?.trim() || "";

  const candidatesCat = [
    catItem?.categoria,
    s?.categoria,
    s?.item?.categoria,
    logMeta?.categoria,
  ];
  const resolvedCat =
    candidatesCat.find((c) => isMeaningfulMaterialText(c))?.trim() || defaultCategoria;

  const resolvedUnidade =
    String(catItem?.unidade || s?.unidade || s?.item?.unidade || "").trim() || "un";

  return {
    codigo: resolvedCodigo,
    descricao: resolvedDesc,
    categoria: resolvedCat,
    unidade: resolvedUnidade,
    catItem,
  };
}
