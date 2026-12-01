export type CategoriaModuloScope = "aquisicao" | "servicos_existentes" | "novos_servicos";

export interface CategoriaSummary {
  nome: string;
  catalogoCount: number;
  registrosCount: number;
  totalCount: number;
}

/**
 * Normaliza o nome de uma categoria para comparação (trim, espaços múltiplos, case-insensitive, sem acentos).
 */
export function normalizeCategoriaKey(value?: string | null): string {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

/**
 * Verifica se um serviço pertence a "Novos Serviços" ou "Serviços Existentes".
 */
export function isNovoServicoRecord(servico: {
  tipo_contratacao?: string | null;
  tipoContratacao?: string | null;
  item?: number | string | null;
}): boolean {
  const tipo = String(servico.tipo_contratacao ?? servico.tipoContratacao ?? "")
    .trim()
    .toLowerCase();
  const itemNum = Number(servico.item);
  return (
    tipo === "novo" ||
    tipo === "novo serviço" ||
    tipo === "novo servico" ||
    (!Number.isNaN(itemNum) && itemNum >= 9000000)
  );
}

/**
 * Agrupa itens do catálogo e registros (solicitações ou serviços) por nome exato de categoria.
 */
export function buildCategoriaSummaries(params: {
  catalogCategories: Array<string | null | undefined>;
  recordCategories: Array<string | null | undefined>;
}): CategoriaSummary[] {
  const map = new Map<string, { catalogoCount: number; registrosCount: number }>();

  const ensureEntry = (raw: string | null | undefined) => {
    const nome = String(raw || "").trim() || "Sem categoria";
    const existing = map.get(nome);
    if (existing) return existing;
    const created = { catalogoCount: 0, registrosCount: 0 };
    map.set(nome, created);
    return created;
  };

  for (const cat of params.catalogCategories) {
    ensureEntry(cat).catalogoCount += 1;
  }

  for (const cat of params.recordCategories) {
    ensureEntry(cat).registrosCount += 1;
  }

  return Array.from(map.entries())
    .map(([nome, counts]) => ({
      nome,
      catalogoCount: counts.catalogoCount,
      registrosCount: counts.registrosCount,
      totalCount: counts.catalogoCount + counts.registrosCount,
    }))
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

/**
 * Encontra grupos de categorias que possuem a mesma chave normalizada (ex.: com/sem acento ou maiúscula/minúscula).
 */
export function findInconsistentCategoriaGroups(summaries: CategoriaSummary[]): CategoriaSummary[][] {
  const byKey = new Map<string, CategoriaSummary[]>();
  for (const summary of summaries) {
    const key = normalizeCategoriaKey(summary.nome);
    if (!key) continue;
    const list = byKey.get(key) || [];
    list.push(summary);
    byKey.set(key, list);
  }
  return Array.from(byKey.values()).filter((group) => group.length > 1);
}

