import { describe, expect, it } from "vitest";
import {
  buildTransferOriginMapFromLogs,
  buildTransferOriginTag,
  classifySolicitacaoOrigin,
  detectCurrentTransferOrigin,
  formatTransferOriginLabel,
  mergeTransferOriginIntoObservacao,
  parseTransferOriginFromObservacao,
  preserveTransferOriginInObservacao,
  resolveItemTransferOrigin,
  stripTransferOriginTags,
} from "@/lib/transferOrigin";

const diretoriasMap = {
  "dir-dc": { id: "dir-dc", sigla: "DC", nome: "Diretoria de Comercialização e Relacionamento com Cliente" },
  DC: { id: "dir-dc", sigla: "DC", nome: "Diretoria de Comercialização e Relacionamento com Cliente" },
  "dir-de": { id: "dir-de", sigla: "DE", nome: "Diretoria de Engenharia e Meio Ambiente" },
  DE: { id: "dir-de", sigla: "DE", nome: "Diretoria de Engenharia e Meio Ambiente" },
  "dir-dg": { id: "dir-dg", sigla: "DG", nome: "Diretoria de Gestão Administrativa Financeira e de Pessoas" },
  DG: { id: "dir-dg", sigla: "DG", nome: "Diretoria de Gestão Administrativa Financeira e de Pessoas" },
  "dir-pr": { id: "dir-pr", sigla: "PR", nome: "Diretoria da Presidência" },
  PR: { id: "dir-pr", sigla: "PR", nome: "Diretoria da Presidência" },
};

const gerenciasMap = {
  "ger-de": { id: "ger-de", sigla: "DE", nome: "Diretoria", diretoria_id: "dir-de" },
  "ger-epro": { id: "ger-epro", sigla: "EPRO", nome: "Gerência de Projetos", diretoria_id: "dir-de" },
  "ger-eobr": { id: "ger-eobr", sigla: "EOBR", nome: "Gerência de Obras", diretoria_id: "dir-de" },
  "ger-gsad": { id: "ger-gsad", sigla: "GSAD", nome: "Gerência de Suporte Administrativo", diretoria_id: "dir-dg" },
  "ger-audit": { id: "ger-audit", sigla: "AUDIT", nome: "Auditoria Interna", diretoria_id: "dir-pr" },
};

describe("transferOrigin", () => {
  it("identifica transferência de Diretoria para Diretoria ou Gerência", () => {
    const origin = detectCurrentTransferOrigin({
      gerenciaId: "ger-de",
      diretoriaSigla: "DE",
      gerenciasMap,
    });
    expect(origin).toEqual({ tipo: "diretoria", sigla: "DE" });

    const tag = buildTransferOriginTag(origin);
    expect(tag).toBe("[Transferido da Diretoria DE]");

    const resolved = resolveItemTransferOrigin({
      id: "sol-1",
      observacao: tag,
      diretoriasMap,
      gerenciasMap,
    });
    expect(formatTransferOriginLabel(resolved)).toBe("Origem: Diretoria DE");
  });

  it("identifica transferência de Gerência para outra Gerência", () => {
    const origin = detectCurrentTransferOrigin({
      gerenciaId: "ger-epro",
      diretoriaSigla: "DE",
      gerenciasMap,
    });
    expect(origin).toEqual({ tipo: "gerencia", sigla: "EPRO" });

    const tag = buildTransferOriginTag(origin);
    expect(tag).toBe("[Transferido da Gerência EPRO]");

    const resolved = resolveItemTransferOrigin({
      id: "sol-2",
      observacao: tag,
      diretoriasMap,
      gerenciasMap,
    });
    expect(formatTransferOriginLabel(resolved)).toBe("Origem: Diretoria DE • Gerência EPRO");
  });

  it("exibe sigla da diretoria e sigla da gerência mesmo para gerências como GSAD ou AUDIT", () => {
    const resolvedGsad = resolveItemTransferOrigin({
      observacao: "[Transferido da Gerência GSAD]",
      diretoriasMap,
      gerenciasMap,
    });
    expect(formatTransferOriginLabel(resolvedGsad)).toBe("Origem: Diretoria DG • Gerência GSAD");

    const parsed = parseTransferOriginFromObservacao("[Transferido da Gerência AUDIT]");
    const enriched = resolveItemTransferOrigin({
      observacao: parsed ? "[Transferido da Gerência AUDIT]" : "",
      diretoriasMap,
      gerenciasMap,
    });
    expect(formatTransferOriginLabel(enriched)).toBe("Origem: Diretoria PR • Gerência AUDIT");
  });

  it("substitui tag anterior ao retransferir sem duplicar e preservando comentário", () => {
    const merged = mergeTransferOriginIntoObservacao(
      "[Transferido da Diretoria DC] Urgente para 2027",
      "[Transferido da Gerência EPRO]"
    );
    expect(merged).toBe("[Transferido da Gerência EPRO] Urgente para 2027");
  });

  it("preserva a origem ao editar a observação do usuário", () => {
    const existing = "[Transferido da Diretoria DC] Nota inicial";
    expect(stripTransferOriginTags(existing)).toBe("Nota inicial");

    const updated = preserveTransferOriginInObservacao(existing, "Nota atualizada");
    expect(updated).toBe("[Transferido da Diretoria DC] Nota atualizada");
  });

  it("recupera origem pelos logs de atividade quando observacao não possui tag (ex.: item já aprovado)", () => {
    const logs = [
      {
        id: "log-1",
        acao: "TRANSFERIR",
        tabela_afetada: "solicitacoes",
        registro_id: "MACROMEDIDORES",
        created_at: "2026-10-01T10:00:00Z",
        detalhes: {
          acao: "transferir_categoria_aquisicao",
          sourceDiretoriaId: "dir-dc",
          solicitacao_ids: ["sol-aprovado-1"],
          itens_origem_info: [
            { id: "sol-aprovado-1", gerencia_id: "ger-dc", diretoria_id: "dir-dc", status: "enviado" },
          ],
        },
      },
      {
        id: "log-2",
        acao: "TRANSFERIR",
        tabela_afetada: "solicitacoes",
        registro_id: "sol-aprovado-2",
        created_at: "2026-10-02T10:00:00Z",
        detalhes: {
          acao: "transferir_para_gerencia",
          sourceDiretoriaId: "dir-de",
          origem_gerencia_id: "ger-eobr",
        },
      },
    ];

    const originByItemId = buildTransferOriginMapFromLogs(logs, diretoriasMap, gerenciasMap);

    const resolved1 = resolveItemTransferOrigin({
      id: "sol-aprovado-1",
      observacao: "",
      diretoriasMap,
      gerenciasMap,
      originByItemId,
    });
    expect(formatTransferOriginLabel(resolved1)).toBe("Origem: Diretoria DC");

    const resolved2 = resolveItemTransferOrigin({
      id: "sol-aprovado-2",
      observacao: "",
      diretoriasMap,
      gerenciasMap,
      originByItemId,
    });
    expect(formatTransferOriginLabel(resolved2)).toBe("Origem: Diretoria DE • Gerência EOBR");
  });

  it("não infere origem quando não há registro de transferência", () => {
    const resolved = resolveItemTransferOrigin({
      id: "sol-sem-transferencia",
      observacao: "Comentário comum",
      diretoriasMap,
      gerenciasMap,
      originByItemId: {},
    });
    expect(resolved).toBeNull();
    expect(formatTransferOriginLabel(resolved)).toBeNull();
  });

  it("classifica corretamente itens NATIVO, TRANSFERIDO (incluindo diretoria_origem_id) e legados indeterminados", () => {
    const nativoPersistido = classifySolicitacaoOrigin({
      item: { id: "s1", tipo_origem: "NATIVO", diretoria_id: "dir-dg" },
      currentDiretoriaId: "dir-dg",
      currentDiretoriaSigla: "DG",
      diretoriasMap,
      gerenciasMap,
    });
    expect(nativoPersistido).toBe("NATIVO");

    const nativoGerencia = classifySolicitacaoOrigin({
      item: { id: "s2", gerencia_id: "ger-gsad", diretoria_id: "dir-dg" },
      currentDiretoriaId: "dir-dg",
      currentDiretoriaSigla: "DG",
      diretoriasMap,
      gerenciasMap,
    });
    expect(nativoGerencia).toBe("NATIVO");

    const transferidoDb = classifySolicitacaoOrigin({
      item: { id: "s3", tipo_origem: "TRANSFERIDO", diretoria_origem_id: "dir-de", diretoria_id: "dir-dg" },
      currentDiretoriaId: "dir-dg",
      currentDiretoriaSigla: "DG",
      diretoriasMap,
      gerenciasMap,
    });
    expect(transferidoDb).toBe("TRANSFERIDO");

    const labelDb = formatTransferOriginLabel(
      resolveItemTransferOrigin({
        id: "s3",
        diretoriaOrigemId: "dir-de",
        diretoriasMap,
        gerenciasMap,
      })
    );
    expect(labelDb).toBe("Origem: Diretoria DE");

    const legadoIndeterminado = classifySolicitacaoOrigin({
      item: { id: "s4", gerencia_id: "ger-de", diretoria_id: "dir-de" },
      currentDiretoriaId: "dir-de",
      currentDiretoriaSigla: "DE",
      diretoriasMap,
      gerenciasMap,
    });
    expect(legadoIndeterminado).toBeNull();
  });
});

