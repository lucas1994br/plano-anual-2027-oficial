import { DIRETORIA_GERENCIAS, GERENCIA_NOME_POR_SIGLA } from "@/data/gerencias";
import { Diretoria, Gerencia } from "@/types/plan";

export type TransferOriginType = "diretoria" | "gerencia";

export interface TransferOriginInfo {
  tipo: TransferOriginType;
  sigla?: string;
  diretoriaSigla?: string;
  nome?: string;
  semCusto?: boolean;
}

const ANY_TRANSFER_TAG_REGEX = /\[(Transferido[^\]]+|Categoria transferida[^\]]+)\]/gi;
const FIRST_TRANSFER_TAG_REGEX = /\[(Transferido[^\]]+|Categoria transferida[^\]]+)\]/i;

/**
 * Constrói a tag padronizada de origem para persistência em `observacao`.
 */
export function buildTransferOriginTag(params: {
  tipo: TransferOriginType;
  sigla: string;
  semCusto?: boolean;
}): string {
  const sigla = String(params.sigla || "").trim();
  if (!sigla) return "";

  if (params.tipo === "gerencia") {
    return params.semCusto
      ? `[Transferido sem custo da Gerência ${sigla}]`
      : `[Transferido da Gerência ${sigla}]`;
  }

  return params.semCusto
    ? `[Transferido sem custo da Diretoria ${sigla}]`
    : `[Transferido da Diretoria ${sigla}]`;
}

/**
 * Extrai a tag de transferência existente em `observacao`, se houver.
 */
export function extractTransferOriginTag(observacao?: string | null): string | null {
  if (!observacao) return null;
  const match = String(observacao).match(FIRST_TRANSFER_TAG_REGEX);
  return match ? match[0] : null;
}

/**
 * Remove tags de transferência para exibir apenas o comentário livre do usuário.
 */
export function stripTransferOriginTags(observacao?: string | null): string {
  if (!observacao) return "";
  return String(observacao).replace(ANY_TRANSFER_TAG_REGEX, "").replace(/\s{2,}/g, " ").trim();
}

/**
 * Atualiza a `observacao` com a nova tag de origem, substituindo tags antigas para
 * refletir quem efetivamente encaminhou o item na transferência mais recente.
 */
export function mergeTransferOriginIntoObservacao(
  observacao: string | undefined | null,
  tagOrigem: string
): string {
  const cleanObs = stripTransferOriginTags(observacao);
  const cleanTag = String(tagOrigem || "").trim();
  if (!cleanTag) return cleanObs;
  return cleanObs ? `${cleanTag} ${cleanObs}` : cleanTag;
}

/**
 * Preserva a tag de origem existente quando o usuário edita o texto da observação.
 */
export function preserveTransferOriginInObservacao(
  existingObservacao: string | undefined | null,
  newUserObservacao: string
): string {
  const existingTag = extractTransferOriginTag(existingObservacao);
  const trimmedNew = String(newUserObservacao || "").trim();
  if (!existingTag) return trimmedNew;
  if (FIRST_TRANSFER_TAG_REGEX.test(trimmedNew)) return trimmedNew;
  return trimmedNew ? `${existingTag} ${trimmedNew}` : existingTag;
}

/**
 * Faz o parse da tag de origem presente em `observacao`.
 */
export function parseTransferOriginFromObservacao(
  observacao?: string | null
): TransferOriginInfo | null {
  if (!observacao) return null;
  const obs = String(observacao);

  const gerenciaMatch = obs.match(/\[Transferido\s+(sem custo\s+)?da\s+Ger[êe]ncia\s+([^\]]+)\]/i);
  if (gerenciaMatch) {
    return {
      tipo: "gerencia",
      sigla: gerenciaMatch[2].trim(),
      semCusto: Boolean(gerenciaMatch[1]),
    };
  }

  const diretoriaMatch = obs.match(/\[Transferido\s+(sem custo\s+)?da\s+Diretoria\s+([^\]]+)\]/i);
  if (diretoriaMatch) {
    return {
      tipo: "diretoria",
      sigla: diretoriaMatch[2].trim(),
      semCusto: Boolean(diretoriaMatch[1]),
    };
  }

  const catMatch = obs.match(/\[Categoria transferida(?:\s+da\s+Diretoria\s+([^\]]+?))?\s+sem custo financeiro\]/i);
  if (catMatch && catMatch[1]) {
    return {
      tipo: "diretoria",
      sigla: catMatch[1].trim(),
      semCusto: true,
    };
  }

  return null;
}

/**
 * Verifica se um registro de gerência representa uma gerência real (e não a gerência virtual da própria diretoria).
 */
export function isRealGerenciaRecord(
  gerencia: Partial<Gerencia> | undefined | null,
  diretoriaSigla?: string
): boolean {
  if (!gerencia) return false;
  const sig = String(gerencia.sigla || "").trim().toUpperCase();
  const nome = String(gerencia.nome || "").trim().toLowerCase();
  const dirSig = String(diretoriaSigla || "").trim().toUpperCase();

  if (!sig && !nome) return false;
  if (dirSig && sig === dirSig) return false;
  if (sig === "PRG") return false;
  if (nome === "diretoria" || nome.startsWith("diretoria ") || nome.includes("presidência")) {
    return false;
  }
  return true;
}

/**
 * Determina se quem está encaminhando o item na transferência atual é uma Gerência ou uma Diretoria.
 */
export function detectCurrentTransferOrigin(params: {
  gerenciaId?: string | null;
  diretoriaSigla?: string;
  gerenciasMap?: Record<string, Partial<Gerencia>>;
}): { tipo: TransferOriginType; sigla: string } {
  const { gerenciaId, diretoriaSigla = "", gerenciasMap = {} } = params;
  const gerObj = gerenciaId ? gerenciasMap[String(gerenciaId)] : undefined;

  if (gerObj && isRealGerenciaRecord(gerObj, diretoriaSigla) && gerObj.sigla) {
    return {
      tipo: "gerencia",
      sigla: String(gerObj.sigla).trim().toUpperCase(),
    };
  }

  return {
    tipo: "diretoria",
    sigla: String(diretoriaSigla || "").trim().toUpperCase(),
  };
}

function findDiretoriaSiglaByGerenciaSigla(gerenciaSiglaUpper: string): string | undefined {
  if (!gerenciaSiglaUpper) return undefined;
  for (const [dirSigla, gerList] of Object.entries(DIRETORIA_GERENCIAS)) {
    if (gerList.some((g) => g.toUpperCase() === gerenciaSiglaUpper)) {
      return dirSigla;
    }
  }
  return undefined;
}

function enrichOriginName(
  origin: TransferOriginInfo,
  diretoriasMap?: Record<string, Partial<Diretoria>>,
  gerenciasMap?: Record<string, Partial<Gerencia>>
): TransferOriginInfo {
  const sigla = String(origin.sigla || "").trim();
  const siglaUpper = sigla.toUpperCase();

  if (origin.tipo === "diretoria") {
    const dir =
      diretoriasMap?.[sigla] ||
      diretoriasMap?.[siglaUpper] ||
      diretoriasMap?.[sigla.toLowerCase()];
    const resolvedDirSigla = String(dir?.sigla || origin.diretoriaSigla || siglaUpper || "").trim().toUpperCase();
    return {
      ...origin,
      sigla: resolvedDirSigla || sigla,
      diretoriaSigla: resolvedDirSigla || undefined,
      nome: origin.nome || dir?.nome || undefined,
    };
  }

  let gerNome = origin.nome;
  let diretoriaSigla = origin.diretoriaSigla ? String(origin.diretoriaSigla).trim().toUpperCase() : undefined;
  const matchedGer = gerenciasMap
    ? Object.values(gerenciasMap).find(
        (g) => String(g?.sigla || "").trim().toUpperCase() === siglaUpper
      )
    : undefined;

  if (!gerNome && matchedGer?.nome) {
    gerNome = matchedGer.nome;
  }
  if (!gerNome && siglaUpper) {
    gerNome = GERENCIA_NOME_POR_SIGLA[siglaUpper];
  }

  if (!diretoriaSigla && matchedGer?.diretoria_id && diretoriasMap) {
    const parentDir = diretoriasMap[String(matchedGer.diretoria_id)];
    if (parentDir?.sigla) {
      diretoriaSigla = String(parentDir.sigla).trim().toUpperCase();
    }
  }
  if (!diretoriaSigla) {
    diretoriaSigla = findDiretoriaSiglaByGerenciaSigla(siglaUpper);
  }

  return {
    ...origin,
    sigla: siglaUpper || sigla,
    diretoriaSigla,
    nome: gerNome || undefined,
  };
}

/**
 * Constrói um mapa `itemId -> TransferOriginInfo` a partir dos logs de atividade (`TRANSFERIR`).
 * Usa sempre o log de transferência mais recente (não desfeito) de cada item.
 */
export function buildTransferOriginMapFromLogs(
  logs: any[] | undefined | null,
  diretoriasMap?: Record<string, Partial<Diretoria>>,
  gerenciasMap?: Record<string, Partial<Gerencia>>
): Record<string, TransferOriginInfo> {
  if (!Array.isArray(logs) || logs.length === 0) return {};

  const ordered = [...logs].sort((a, b) => {
    const ta = a?.created_at ? new Date(a.created_at).getTime() : 0;
    const tb = b?.created_at ? new Date(b.created_at).getTime() : 0;
    return ta - tb;
  });

  const result: Record<string, TransferOriginInfo> = {};

  for (const log of ordered) {
    if (!log || log.acao !== "TRANSFERIR") continue;
    const isDeleted =
      log.is_deleted === true ||
      String(log.is_deleted).toLowerCase() === "true" ||
      Boolean(log.deleted_at && String(log.deleted_at).trim() !== "");
    if (isDeleted) continue;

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

    const origemTipoLog: TransferOriginType | undefined =
      det.origem_tipo === "gerencia" || det.origem_tipo === "diretoria"
        ? det.origem_tipo
        : undefined;
    const origemSiglaLog = String(
      det.origem_sigla || det.origemSigla || det.sourceDiretoriaSigla || ""
    ).trim();
    const sourceDirId = String(det.sourceDiretoriaId || det.diretoria_origem_id || "").trim();
    const sourceDir = sourceDirId ? diretoriasMap?.[sourceDirId] : undefined;

    const registerOrigin = (itemId: string, originInfo: TransferOriginInfo | null) => {
      if (!itemId || !originInfo) return;
      result[itemId] = enrichOriginName(originInfo, diretoriasMap, gerenciasMap);
    };

    if (Array.isArray(det.itens_origem_info) && det.itens_origem_info.length > 0) {
      for (const info of det.itens_origem_info) {
        const id = String(info?.id || "").trim();
        if (!id) continue;
        const gerId = String(info?.gerencia_id || "").trim();
        const dirId = String(info?.diretoria_id || sourceDirId || "").trim();
        const dirObj = dirId ? diretoriasMap?.[dirId] : sourceDir;
        const gerObj = gerId ? gerenciasMap?.[gerId] : undefined;

        if (gerObj && isRealGerenciaRecord(gerObj, dirObj?.sigla)) {
          registerOrigin(id, {
            tipo: "gerencia",
            sigla: gerObj.sigla,
            diretoriaSigla: dirObj?.sigla,
            nome: gerObj.nome,
          });
        } else if (dirObj?.sigla || dirObj?.nome || origemSiglaLog) {
          registerOrigin(id, {
            tipo: origemTipoLog || "diretoria",
            sigla: dirObj?.sigla || origemSiglaLog,
            diretoriaSigla: dirObj?.sigla || origemSiglaLog,
            nome: dirObj?.nome,
          });
        }
      }
    }

    const bulkIds: string[] = Array.isArray(det.solicitacao_ids)
      ? det.solicitacao_ids.map((id: any) => String(id)).filter(Boolean)
      : [];

    if (bulkIds.length > 0) {
      for (const id of bulkIds) {
        if (result[id] && Array.isArray(det.itens_origem_info)) continue;
        if (origemTipoLog === "gerencia" && origemSiglaLog) {
          registerOrigin(id, { tipo: "gerencia", sigla: origemSiglaLog });
        } else if (sourceDir?.sigla || sourceDir?.nome || origemSiglaLog) {
          registerOrigin(id, {
            tipo: origemTipoLog || "diretoria",
            sigla: sourceDir?.sigla || origemSiglaLog,
            nome: sourceDir?.nome,
          });
        }
      }
    }

    if (log.registro_id && log.tabela_afetada === "solicitacoes" && !String(log.registro_id).startsWith("BULK")) {
      const id = String(log.registro_id);
      const gerOrigemId = String(det.origem_gerencia_id || "").trim();
      const gerOrigemObj = gerOrigemId ? gerenciasMap?.[gerOrigemId] : undefined;

      if (gerOrigemObj && isRealGerenciaRecord(gerOrigemObj, sourceDir?.sigla)) {
        registerOrigin(id, {
          tipo: "gerencia",
          sigla: gerOrigemObj.sigla,
          diretoriaSigla: sourceDir?.sigla,
          nome: gerOrigemObj.nome,
        });
      } else if (origemTipoLog === "gerencia" && origemSiglaLog) {
        registerOrigin(id, { tipo: "gerencia", sigla: origemSiglaLog, diretoriaSigla: sourceDir?.sigla });
      } else if (sourceDir?.sigla || sourceDir?.nome || origemSiglaLog) {
        registerOrigin(id, {
          tipo: origemTipoLog || "diretoria",
          sigla: sourceDir?.sigla || origemSiglaLog,
          diretoriaSigla: sourceDir?.sigla || origemSiglaLog,
          nome: sourceDir?.nome,
        });
      }
    }
  }

  return result;
}

/**
 * Resolve a origem de transferência de um item a partir de `observacao` ou, como fallback,
 * dos logs de transferência (`atividade_logs`). Nunca infere a partir do painel atual.
 */
export function resolveItemTransferOrigin(params: {
  id?: string | null;
  observacao?: string | null;
  diretoriaOrigemId?: string | null;
  diretoriasMap?: Record<string, Partial<Diretoria>>;
  gerenciasMap?: Record<string, Partial<Gerencia>>;
  originByItemId?: Record<string, TransferOriginInfo>;
}): TransferOriginInfo | null {
  const { id, observacao, diretoriaOrigemId, diretoriasMap, gerenciasMap, originByItemId } = params;

  const fromObs = parseTransferOriginFromObservacao(observacao);
  if (fromObs) {
    return enrichOriginName(fromObs, diretoriasMap, gerenciasMap);
  }

  if (id && originByItemId?.[String(id)]) {
    return enrichOriginName(originByItemId[String(id)], diretoriasMap, gerenciasMap);
  }

  if (diretoriaOrigemId && diretoriasMap) {
    const dir = diretoriasMap[String(diretoriaOrigemId)];
    if (dir?.sigla || dir?.nome) {
      return enrichOriginName(
        {
          tipo: "diretoria",
          sigla: dir.sigla,
          diretoriaSigla: dir.sigla,
          nome: dir.nome,
        },
        diretoriasMap,
        gerenciasMap
      );
    }
  }

  return null;
}

export type SolicitacaoOriginKind = "NATIVO" | "TRANSFERIDO" | null;

/**
 * Classifica a procedência de um item para filtragem e exibição no painel de aprovação:
 * - "TRANSFERIDO": possui `tipo_origem === 'TRANSFERIDO'`, `diretoria_origem_id`, tag em `observacao` ou log `TRANSFERIR`.
 * - "NATIVO": possui `tipo_origem === 'NATIVO'` ou evidência real de criação local (gerência real da diretoria / log `CRIAR`) sem transferência.
 * - null: registro legado sem evidência suficiente (não é classificado artificialmente como nativo).
 */
export function classifySolicitacaoOrigin(params: {
  item: {
    id?: string | null;
    observacao?: string | null;
    tipo_origem?: "NATIVO" | "TRANSFERIDO" | null;
    diretoria_origem_id?: string | null;
    gerencia_id?: string | null;
    diretoria_id?: string | null;
  };
  currentDiretoriaId?: string | null;
  currentDiretoriaSigla?: string | null;
  diretoriasMap?: Record<string, Partial<Diretoria>>;
  gerenciasMap?: Record<string, Partial<Gerencia>>;
  originByItemId?: Record<string, TransferOriginInfo>;
  createdItemIds?: Set<string>;
}): SolicitacaoOriginKind {
  const {
    item,
    currentDiretoriaId,
    currentDiretoriaSigla,
    diretoriasMap,
    gerenciasMap,
    originByItemId,
    createdItemIds,
  } = params;

  const transferOrigin = resolveItemTransferOrigin({
    id: item.id,
    observacao: item.observacao,
    diretoriaOrigemId: item.diretoria_origem_id,
    diretoriasMap,
    gerenciasMap,
    originByItemId,
  });

  if (item.tipo_origem === "TRANSFERIDO" || Boolean(item.diretoria_origem_id) || transferOrigin !== null) {
    return "TRANSFERIDO";
  }

  if (item.tipo_origem === "NATIVO") {
    return "NATIVO";
  }

  if (item.id && createdItemIds?.has(String(item.id))) {
    return "NATIVO";
  }

  if (item.gerencia_id && gerenciasMap && currentDiretoriaId) {
    const ger = gerenciasMap[String(item.gerencia_id)];
    if (
      ger &&
      String(ger.diretoria_id || "") === String(currentDiretoriaId) &&
      isRealGerenciaRecord(ger, currentDiretoriaSigla || undefined)
    ) {
      return "NATIVO";
    }
  }

  return null;
}

/**
 * Formata o texto discreto exibido na coluna Descrição usando as siglas:
 * - Diretoria: "Origem: Diretoria DE"
 * - Gerência: "Origem: Diretoria DG • Gerência GSAD" (ou "Origem: Gerência GSAD" se sem diretoria)
 */
export function formatTransferOriginLabel(origin: TransferOriginInfo | null): string | null {
  if (!origin) return null;
  const sigla = String(origin.sigla || "").trim().toUpperCase();
  const dirSigla = String(origin.diretoriaSigla || "").trim().toUpperCase();

  if (origin.tipo === "diretoria") {
    const target = dirSigla || sigla || String(origin.nome || "").trim();
    if (!target) return null;
    if (/^diretoria\b/i.test(target)) {
      return `Origem: ${target}`;
    }
    return `Origem: Diretoria ${target}`;
  }

  const gerTarget = sigla || String(origin.nome || "").trim();
  if (!gerTarget) return null;

  if (dirSigla) {
    return `Origem: Diretoria ${dirSigla} • Gerência ${gerTarget}`;
  }
  if (/^ger[êe]ncia\b/i.test(gerTarget)) {
    return `Origem: ${gerTarget}`;
  }
  return `Origem: Gerência ${gerTarget}`;
}

