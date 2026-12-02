import { describe, expect, it } from "vitest";
import {
  buildMaterialMetadataFromLogs,
  extractCodigoFromSyntheticItemId,
  resolveSolicitacaoMaterial,
} from "@/lib/materialIdentification";

const catalogoById = new Map([
  [
    "uuid-custeio-1",
    {
      id: "uuid-custeio-1",
      codigo: 102030,
      descricao: "PARAFUSO SEXTAVADO AÇO INOX M10 X 40MM",
      categoria: "MATERIAIS DE CUSTEIO",
      unidade: "UND",
      valor_unitario: 28.13,
    },
  ],
  [
    "uuid-hidro-1",
    {
      id: "uuid-hidro-1",
      codigo: 65614,
      descricao: "HIDRÔMETRO TIPO WOLTMANN, Q3 40,0 M³/H X DN 50, PREQUIPADO SAÍDA PULSADA",
      categoria: "HIDRÔMETROS",
      unidade: "UND",
      valor_unitario: 1500,
    },
  ],
]);

const catalogoByCodigo = new Map([
  [102030, catalogoById.get("uuid-custeio-1")!],
  [65614, catalogoById.get("uuid-hidro-1")!],
]);

describe("materialIdentification", () => {
  it("recupera código e nome de MATERIAIS DE CUSTEIO quando s.codigo é 0 mas item_id existe no catálogo", () => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: {
        id: "sol-1",
        item_id: "uuid-custeio-1",
        codigo: 0,
        descricao: "",
        categoria: "MATERIAIS DE CUSTEIO",
        status: "aprovado",
      },
      catalogoById,
      catalogoByCodigo,
    });

    expect(resolved.codigo).toBe(102030);
    expect(resolved.descricao).toBe("PARAFUSO SEXTAVADO AÇO INOX M10 X 40MM");
    expect(resolved.categoria).toBe("MATERIAIS DE CUSTEIO");
    expect(resolved.unidade).toBe("UND");
  });

  it("recupera código e nome a partir de ID sintético item-XXXXX", () => {
    expect(extractCodigoFromSyntheticItemId("item-102030")).toBe(102030);

    const resolved = resolveSolicitacaoMaterial({
      solicitacao: {
        id: "sol-2",
        item_id: "item-102030",
        status: "aprovado",
      },
      catalogoById,
      catalogoByCodigo,
    });

    expect(resolved.codigo).toBe(102030);
    expect(resolved.descricao).toBe("PARAFUSO SEXTAVADO AÇO INOX M10 X 40MM");
    expect(resolved.categoria).toBe("MATERIAIS DE CUSTEIO");
  });

  it("recupera identificação via logs de atividade quando item_id e codigo estão ausentes na solicitação", () => {
    const logs = [
      {
        id: "log-1",
        tabela_afetada: "solicitacoes",
        registro_id: "sol-sem-fk",
        acao: "CRIAR",
        detalhes: {
          item_codigo: 102030,
          descricao: "PARAFUSO SEXTAVADO AÇO INOX M10 X 40MM",
          categoria: "MATERIAIS DE CUSTEIO",
        },
      },
    ];
    const logMetadataById = buildMaterialMetadataFromLogs(logs);

    const resolved = resolveSolicitacaoMaterial({
      solicitacao: {
        id: "sol-sem-fk",
        item_id: null,
        codigo: 0,
        descricao: "",
        status: "aprovado",
      },
      catalogoById,
      catalogoByCodigo,
      logMetadataById,
    });

    expect(resolved.codigo).toBe(102030);
    expect(resolved.descricao).toBe("PARAFUSO SEXTAVADO AÇO INOX M10 X 40MM");
    expect(resolved.categoria).toBe("MATERIAIS DE CUSTEIO");
  });

  it("mantém funcionamento normal para outras categorias como HIDRÔMETROS", () => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: {
        id: "sol-hidro",
        item_id: "uuid-hidro-1",
        codigo: 65614,
        status: "aprovado",
      },
      catalogoById,
      catalogoByCodigo,
    });

    expect(resolved.codigo).toBe(65614);
    expect(resolved.descricao).toBe(
      "HIDRÔMETRO TIPO WOLTMANN, Q3 40,0 M³/H X DN 50, PREQUIPADO SAÍDA PULSADA"
    );
    expect(resolved.categoria).toBe("HIDRÔMETROS");
  });

  it("não inventa dados fictícios quando não existe nenhuma fonte real", () => {
    const resolved = resolveSolicitacaoMaterial({
      solicitacao: {
        id: "sol-orfa-total",
        item_id: null,
        codigo: 0,
        descricao: "Material não especificado",
        categoria: "diversos",
      },
      catalogoById,
      catalogoByCodigo,
      logMetadataById: {},
    });

    expect(resolved.codigo).toBe(0);
    expect(resolved.descricao).toBe("");
    expect(resolved.categoria).toBe("MATERIAIS DE CUSTEIO");
  });
});

