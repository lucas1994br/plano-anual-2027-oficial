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

export function hasValidMaterialIdentification(item?: {
  codigo?: unknown;
  descricao?: string | null;
} | null): boolean {
  if (!item) return false;
  const code = Number(item.codigo);
  return (Number.isFinite(code) && code > 0) || isMeaningfulMaterialText(item.descricao);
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

function normalizeUnitForSignature(unidade?: string | null): string {
  const u = String(unidade || "").trim().toLowerCase();
  if (!u || u === "un" || u === "und" || u === "unid" || u === "unidade") return "un";
  return u;
}

export function buildCatalogSignature(
  categoria?: string | null,
  unidade?: string | null,
  valorUnitario?: number | string | null
): string {
  const cat = String(categoria || "").trim().toLowerCase();
  const un = normalizeUnitForSignature(unidade);
  const val = Number(valorUnitario ?? 0);
  if (!cat || !Number.isFinite(val) || val <= 0) return "";
  return `${cat}|${un}|${val.toFixed(2)}`;
}

export function buildCatalogPriceSignature(
  categoria?: string | null,
  valorUnitario?: number | string | null
): string {
  const cat = String(categoria || "").trim().toLowerCase();
  const val = Number(valorUnitario ?? 0);
  if (!cat || !Number.isFinite(val) || val <= 0) return "";
  return `${cat}|${val.toFixed(2)}`;
}

export function buildCatalogUniqueSignatureMap(
  items: CatalogItemLike[] | undefined | null
): Map<string, CatalogItemLike | null> {
  const map = new Map<string, CatalogItemLike | null>();
  if (!Array.isArray(items)) return map;
  for (const item of items) {
    if (!item || !(Number(item.codigo) > 0) || !isMeaningfulMaterialText(item.descricao)) continue;
    const sig = buildCatalogSignature(item.categoria, item.unidade, item.valor_unitario);
    if (sig) {
      if (map.has(sig)) {
        map.set(sig, null);
      } else {
        map.set(sig, item);
      }
    }
    const priceSig = buildCatalogPriceSignature(item.categoria, item.valor_unitario);
    if (priceSig) {
      if (map.has(priceSig)) {
        map.set(priceSig, null);
      } else {
        map.set(priceSig, item);
      }
    }
  }
  return map;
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

    if (Array.isArray(det.itens_origem_info)) {
      for (const info of det.itens_origem_info) {
        if (!info || !info.id) continue;
        const infoId = String(info.id).trim();
        const infoCodigo = Number(info.codigo ?? info.item_codigo) || 0;
        const infoItemId = info.item_id ? String(info.item_id).trim() : undefined;
        const infoDesc = isMeaningfulMaterialText(info.descricao)
          ? String(info.descricao).trim()
          : undefined;
        const infoCat = isMeaningfulMaterialText(info.categoria)
          ? String(info.categoria).trim()
          : undefined;
        if (!infoCodigo && !infoItemId && !infoDesc && !infoCat) continue;
        const existing = result[infoId] || {};
        result[infoId] = {
          item_id: existing.item_id || infoItemId,
          codigo: existing.codigo || (infoCodigo > 0 ? infoCodigo : undefined),
          descricao: existing.descricao || infoDesc,
          categoria: existing.categoria || infoCat,
        };
      }
    }

    if (!regId || regId.startsWith("BULK")) continue;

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
  catalogoBySignature?: Map<string, CatalogItemLike | null>;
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
    catalogoBySignature,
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

  let catItem =
    (initialCode > 0 ? catalogoByCodigo?.get(initialCode) : undefined) ||
    (itemIdKey ? catalogoById?.get(itemIdKey) : undefined) ||
    null;

  if (!catItem && initialCode === 0 && !isMeaningfulMaterialText(s?.descricao) && catalogoBySignature) {
    const catName = s?.categoria || s?.item?.categoria || logMeta?.categoria;
    const unitName = s?.unidade || s?.item?.unidade || "UND";
    const unitVal = s?.valor_unitario ?? s?.valorUnitario ?? s?.item?.valor_unitario;
    const sig = buildCatalogSignature(catName, unitName, unitVal);
    if (sig) {
      catItem = catalogoBySignature.get(sig) || null;
    }
    if (!catItem) {
      const priceSig = buildCatalogPriceSignature(catName, unitVal);
      if (priceSig) {
        catItem = catalogoBySignature.get(priceSig) || null;
      }
    }
  }

  if (!catItem && s?.item) {
    catItem = s.item;
  }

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
