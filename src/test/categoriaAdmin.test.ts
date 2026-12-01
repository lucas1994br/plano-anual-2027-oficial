import { describe, expect, it } from "vitest";
import {
  buildCategoriaSummaries,
  findInconsistentCategoriaGroups,
  isNovoServicoRecord,
  normalizeCategoriaKey,
} from "@/lib/categoriaAdmin";

describe("categoriaAdmin", () => {
  it("normaliza categorias ignorando acentos, caixa e espaços extras", () => {
    expect(normalizeCategoriaKey("  ferramentas   pereciveis ")).toBe("FERRAMENTAS PERECIVEIS");
    expect(normalizeCategoriaKey("FERRAMENTAS PERECÍVEIS")).toBe("FERRAMENTAS PERECIVEIS");
    expect(normalizeCategoriaKey("MATERIAIS HIDRÁULICOS")).toBe(
      normalizeCategoriaKey("MATERIAIS HIDRAULICOS")
    );
  });

  it("diferencia serviços existentes de novos serviços", () => {
    expect(isNovoServicoRecord({ tipo_contratacao: "Renovação", item: 12 })).toBe(false);
    expect(isNovoServicoRecord({ tipo_contratacao: "Contínuo", item: 105 })).toBe(false);
    expect(isNovoServicoRecord({ tipo_contratacao: "Novo", item: 15 })).toBe(true);
    expect(isNovoServicoRecord({ tipo_contratacao: "Novo Serviço", item: 22 })).toBe(true);
    expect(isNovoServicoRecord({ tipo_contratacao: "Outros", item: 9000001 })).toBe(true);
  });

  it("agrupa quantidades do catálogo e de solicitações/serviços por categoria", () => {
    const summaries = buildCategoriaSummaries({
      catalogCategories: [
        "FERRAMENTAS PERECÍVEIS",
        "FERRAMENTAS PERECIVEIS",
        "MATERIAIS HIDRÁULICOS",
      ],
      recordCategories: [
        "FERRAMENTAS PERECÍVEIS",
        "FERRAMENTAS PERECÍVEIS",
        "MATERIAIS HIDRAULICOS",
      ],
    });

    expect(summaries).toEqual([
      { nome: "FERRAMENTAS PERECIVEIS", catalogoCount: 1, registrosCount: 0, totalCount: 1 },
      { nome: "FERRAMENTAS PERECÍVEIS", catalogoCount: 1, registrosCount: 2, totalCount: 3 },
      { nome: "MATERIAIS HIDRAULICOS", catalogoCount: 0, registrosCount: 1, totalCount: 1 },
      { nome: "MATERIAIS HIDRÁULICOS", catalogoCount: 1, registrosCount: 0, totalCount: 1 },
    ]);

    const inconsistent = findInconsistentCategoriaGroups(summaries);
    expect(inconsistent).toHaveLength(2);
  });
});
