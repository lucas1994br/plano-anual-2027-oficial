import { describe, it, expect } from "vitest";
import {
  deduplicateCatalogoServicos,
  deduplicateServicosById,
  deduplicateServicosPropriosByItem,
  normalizeServicoItemKey,
} from "@/lib/deduplicateServicos";

describe("deduplicateServicos", () => {
  it("normaliza códigos numéricos com zeros à esquerda ou espaços", () => {
    expect(normalizeServicoItemKey("003169")).toBe("3169");
    expect(normalizeServicoItemKey(" 3169 ")).toBe("3169");
    expect(normalizeServicoItemKey(3169)).toBe("3169");
    expect(normalizeServicoItemKey("ABC-1")).toBe("ABC-1");
    expect(normalizeServicoItemKey(null)).toBe("");
  });

  it("remove duplicação visual de mesmo serviço distribuído em várias gerências em Seus Serviços", () => {
    const rows = [
      { id: "1", item: 3169, gerencia: "OCNP", status: "rascunho", estimativaValor: 0.01 },
      { id: "2", item: 3169, gerencia: "OCSD", status: "rascunho", estimativaValor: 0.01 },
      { id: "3", item: 3169, gerencia: "OCS", status: "rascunho", estimativaValor: 0.01 },
      { id: "4", item: 3169, gerencia: "ODCD", status: "rascunho", estimativaValor: 0.01 },
      { id: "5", item: 3169, gerencia: "OCSII", status: "rascunho", estimativaValor: 0.01 },
      { id: "6", item: 3170, gerencia: "DG", status: "rascunho", estimativaValor: 100 },
    ];

    const result = deduplicateServicosPropriosByItem(rows, {
      diretoriaSigla: "DG",
      dgGerenciaId: "dg-ger-id",
    });

    expect(result).toHaveLength(2);
    expect(result.map((r) => r.item)).toEqual([3169, 3170]);
  });

  it("prioriza o registro da própria diretoria quando houver múltiplos registros do mesmo item", () => {
    const rows = [
      { id: "1", item: 3169, gerencia: "OCNP", status: "rascunho", estimativaValor: 0.01 },
      { id: "2", item: 3169, gerencia: "DG", status: "rascunho", estimativaValor: 0.01 },
      { id: "3", item: 3169, gerencia: "OCSD", status: "enviado", estimativaValor: 500 },
    ];

    const result = deduplicateServicosPropriosByItem(rows, {
      diretoriaSigla: "DG",
    });

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe("2");
    expect(result[0].gerencia).toBe("DG");
  });

  it("deduplica itens de catálogo por item normalizado e id", () => {
    const catalogo = [
      { id: "c1", item: "003169" },
      { id: "c2", item: 3169 },
      { id: "c1", item: 3170 },
      { id: "c3", item: 3171 },
    ];

    const result = deduplicateCatalogoServicos(catalogo);
    expect(result).toHaveLength(2);
    expect(result.map((c) => c.id)).toEqual(["c1", "c3"]);
  });

  it("deduplica lista de serviços por id mantendo registros sem id", () => {
    const items = [
      { id: "s1", item: 10 },
      { id: "s1", item: 10 },
      { id: undefined, item: 11 },
      { id: "s2", item: 12 },
    ];

    const result = deduplicateServicosById(items);
    expect(result).toHaveLength(3);
    expect(result.map((i) => i.item)).toEqual([10, 11, 12]);
  });
});

