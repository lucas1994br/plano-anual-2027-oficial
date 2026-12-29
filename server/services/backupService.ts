import fs from "node:fs";
import path from "node:path";
import { sheetsRepository } from "../repositories/sheetsRepository.js";

export type BackupTable = "solicitacoes" | "servicos";
export type BackupType = "factory" | "manual" | "pre-restore";

export interface BackupMetadata {
  id: string;
  name: string;
  type: BackupType;
  createdAt: string;
  tables: BackupTable[];
  counts: {
    solicitacoes: number;
    servicos: number;
  };
  fileSizeBytes: number;
}

interface BackupSnapshotFile {
  id: string;
  name: string;
  type: BackupType;
  createdAt: string;
  tables: BackupTable[];
  counts: {
    solicitacoes: number;
    servicos: number;
  };
  data: {
    solicitacoes?: Record<string, unknown>[];
    servicos?: Record<string, unknown>[];
  };
}

const BACKUPS_DIR = path.resolve(process.cwd(), "database", "backups");
const CHUNK_SIZE = 300;

function ensureBackupsDir(): void {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
}

function sanitizeId(id: string): string {
  const cleaned = String(id || "").trim();
  if (!/^[a-zA-Z0-9_-]+$/.test(cleaned)) {
    throw new Error("Identificador de backup inválido.");
  }
  return cleaned;
}

function getFilePath(id: string): string {
  return path.join(BACKUPS_DIR, `${sanitizeId(id)}.json`);
}

function buildSnapshotId(type: BackupType): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .replace("T", "_")
    .replace("Z", "");
  if (type === "factory") return `factory_${stamp}`;
  if (type === "pre-restore") return `pre_restore_${stamp}`;
  return `backup_${stamp}`;
}

export function listBackups(): BackupMetadata[] {
  ensureBackupsDir();
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((name) => name.endsWith(".json"));

  const list: BackupMetadata[] = [];
  for (const file of files) {
    try {
      const fullPath = path.join(BACKUPS_DIR, file);
      const stat = fs.statSync(fullPath);
      const parsed = JSON.parse(
        fs.readFileSync(fullPath, "utf8")
      ) as BackupSnapshotFile;
      list.push({
        id: parsed.id || file.replace(/\.json$/, ""),
        name: parsed.name || "Snapshot sem nome",
        type: parsed.type || "manual",
        createdAt: parsed.createdAt || stat.mtime.toISOString(),
        tables: Array.isArray(parsed.tables)
          ? parsed.tables
          : ["solicitacoes", "servicos"],
        counts: {
          solicitacoes: Number(parsed.counts?.solicitacoes || 0),
          servicos: Number(parsed.counts?.servicos || 0),
        },
        fileSizeBytes: stat.size,
      });
    } catch {
      // ignora arquivo corrompido
    }
  }

  // Ordena: fábrica primeiro, depois mais recente para mais antigo
  return list.sort((a, b) => {
    if (a.type === "factory" && b.type !== "factory") return -1;
    if (b.type === "factory" && a.type !== "factory") return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export function readBackup(id: string): BackupSnapshotFile {
  const fullPath = getFilePath(id);
  if (!fs.existsSync(fullPath)) {
    throw new Error("Backup não encontrado.");
  }
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as BackupSnapshotFile;
}

export async function createBackup(params?: {
  name?: string;
  type?: BackupType;
  tables?: BackupTable[];
}): Promise<BackupMetadata> {
  ensureBackupsDir();
  const type: BackupType = params?.type || "manual";
  const tables: BackupTable[] =
    params?.tables && params.tables.length > 0
      ? params.tables
      : ["solicitacoes", "servicos"];

  const defaultName =
    type === "factory"
      ? "Backup de Fábrica (Solicitações e Serviços)"
      : type === "pre-restore"
      ? "Backup automático pré-restauração"
      : `Snapshot ${new Date().toLocaleString("pt-BR")}`;

  const name = String(params?.name || "").trim() || defaultName;
  const id = buildSnapshotId(type);
  const createdAt = new Date().toISOString();

  const data: BackupSnapshotFile["data"] = {};
  let solicitacoesCount = 0;
  let servicosCount = 0;

  if (tables.includes("solicitacoes")) {
    const rows = await sheetsRepository.getAction<Record<string, unknown>[]>(
      "getSolicitacoes",
      {},
      { skipCache: true }
    );
    data.solicitacoes = Array.isArray(rows) ? rows : [];
    solicitacoesCount = data.solicitacoes.length;
  }

  if (tables.includes("servicos")) {
    const rows = await sheetsRepository.getAction<Record<string, unknown>[]>(
      "getServicos",
      {},
      { skipCache: true }
    );
    data.servicos = Array.isArray(rows) ? rows : [];
    servicosCount = data.servicos.length;
  }

  const snapshot: BackupSnapshotFile = {
    id,
    name,
    type,
    createdAt,
    tables,
    counts: {
      solicitacoes: solicitacoesCount,
      servicos: servicosCount,
    },
    data,
  };

  const fullPath = getFilePath(id);
  fs.writeFileSync(fullPath, JSON.stringify(snapshot, null, 2), "utf8");
  const stat = fs.statSync(fullPath);

  console.log(
    `[Backup] Snapshot "${name}" (${id}) salvo: ${solicitacoesCount} solicitações, ${servicosCount} serviços`
  );

  return {
    id,
    name,
    type,
    createdAt,
    tables,
    counts: snapshot.counts,
    fileSizeBytes: stat.size,
  };
}

export async function restoreBackup(
  id: string,
  options?: { tables?: BackupTable[] }
): Promise<{
  restored: { solicitacoes: number; servicos: number };
  safetyBackupId: string;
}> {
  const snapshot = readBackup(id);
  const requestedTables: BackupTable[] =
    options?.tables && options.tables.length > 0
      ? options.tables.filter((t) => snapshot.tables.includes(t))
      : snapshot.tables;

  if (requestedTables.length === 0) {
    throw new Error("Nenhuma tabela válida selecionada para restauração.");
  }

  // Snapshot automático de segurança antes de sobrescrever os dados atuais
  const safety = await createBackup({
    name: `Segurança antes de restaurar "${snapshot.name}"`,
    type: "pre-restore",
    tables: requestedTables,
  });

  const restored = { solicitacoes: 0, servicos: 0 };

  if (requestedTables.includes("solicitacoes")) {
    const backupRows = Array.isArray(snapshot.data?.solicitacoes)
      ? snapshot.data.solicitacoes
      : [];
    const currentRows = await sheetsRepository.getAction<
      Record<string, unknown>[]
    >("getSolicitacoes", {}, { skipCache: true });

    const currentIds = (Array.isArray(currentRows) ? currentRows : [])
      .map((r) => String(r.id || "").trim())
      .filter(Boolean);

    for (let i = 0; i < currentIds.length; i += CHUNK_SIZE) {
      await sheetsRepository.postAction("deleteSolicitacoesBulk", {
        ids: currentIds.slice(i, i + CHUNK_SIZE),
      });
    }

    for (let i = 0; i < backupRows.length; i += CHUNK_SIZE) {
      await sheetsRepository.postAction("bulkInsert", {
        sheet: "solicitacoes",
        items: backupRows.slice(i, i + CHUNK_SIZE),
      });
    }
    restored.solicitacoes = backupRows.length;
  }

  if (requestedTables.includes("servicos")) {
    const backupRows = Array.isArray(snapshot.data?.servicos)
      ? snapshot.data.servicos
      : [];
    const currentRows = await sheetsRepository.getAction<
      Record<string, unknown>[]
    >("getServicos", {}, { skipCache: true });

    const currentIds = (Array.isArray(currentRows) ? currentRows : [])
      .map((r) => String(r.id || "").trim())
      .filter(Boolean);

    for (let i = 0; i < currentIds.length; i += CHUNK_SIZE) {
      await sheetsRepository.postAction("deleteServicosBulk", {
        ids: currentIds.slice(i, i + CHUNK_SIZE),
      });
    }

    for (let i = 0; i < backupRows.length; i += CHUNK_SIZE) {
      await sheetsRepository.postAction("bulkInsert", {
        sheet: "servicos",
        items: backupRows.slice(i, i + CHUNK_SIZE),
      });
    }
    restored.servicos = backupRows.length;
  }

  sheetsRepository.invalidateCache();
  console.log(
    `[Backup] Restauração concluída a partir de "${snapshot.name}" (${id}): ${restored.solicitacoes} solicitações, ${restored.servicos} serviços`
  );

  return { restored, safetyBackupId: safety.id };
}

export function deleteBackup(id: string): void {
  const fullPath = getFilePath(id);
  if (!fs.existsSync(fullPath)) {
    throw new Error("Backup não encontrado.");
  }
  fs.unlinkSync(fullPath);
}

