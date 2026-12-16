export function normalizeServicoItemKey(item: unknown): string {
  if (item === undefined || item === null) return "";
  const trimmed = String(item).trim();
  if (!trimmed) return "";
  if (/^\d+$/.test(trimmed)) {
    return String(parseInt(trimmed, 10));
  }
  return trimmed;
}

export function deduplicateCatalogoServicos<T extends { id?: string; item?: unknown }>(
  items: T[]
): T[] {
  const seenItems = new Set<string>();
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (const entry of items) {
    if (entry.id) {
      const idKey = String(entry.id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
    }
    const itemKey = normalizeServicoItemKey(entry.item);
    if (itemKey) {
      if (seenItems.has(itemKey)) continue;
      seenItems.add(itemKey);
    }
    result.push(entry);
  }

  return result;
}

export function deduplicateServicosById<T extends { id?: string }>(items: T[]): T[] {
  const seenIds = new Set<string>();
  const result: T[] = [];

  for (const item of items) {
    if (item.id) {
      const idKey = String(item.id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
    }
    result.push(item);
  }

  return result;
}

type ServicoProprioCandidate = {
  id?: string;
  item?: unknown;
  gerencia?: string;
  unidadeDemandante?: string;
  gerencia_id?: string;
  status?: string;
  estimativaValor?: number;
};

function getServicoProprioPriority(
  s: ServicoProprioCandidate,
  diretoriaSigla?: string,
  dgGerenciaId?: string
): number {
  let score = 0;
  const isDiretoriaRow =
    (diretoriaSigla &&
      (s.gerencia === diretoriaSigla || s.unidadeDemandante === diretoriaSigla)) ||
    (dgGerenciaId && s.gerencia_id === dgGerenciaId);
  if (isDiretoriaRow) score += 100;
  if (s.status && s.status !== "rascunho") score += 10;
  if (Number(s.estimativaValor || 0) > 0) score += 5;
  return score;
}

export function deduplicateServicosPropriosByItem<T extends ServicoProprioCandidate>(
  items: T[],
  options?: { diretoriaSigla?: string; dgGerenciaId?: string }
): T[] {
  const byItem = new Map<string, { item: T; score: number }>();
  const withoutItem: T[] = [];
  const seenIds = new Set<string>();

  for (const entry of items) {
    if (entry.id) {
      const idKey = String(entry.id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
    }

    const itemKey = normalizeServicoItemKey(entry.item);
    if (!itemKey) {
      withoutItem.push(entry);
      continue;
    }

    const score = getServicoProprioPriority(
      entry,
      options?.diretoriaSigla,
      options?.dgGerenciaId
    );
    const existing = byItem.get(itemKey);
    if (!existing || score > existing.score) {
      byItem.set(itemKey, { item: entry, score });
    }
  }

  return [...Array.from(byItem.values()).map((v) => v.item), ...withoutItem];
}

