import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Download,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button.tsx";
import { Card } from "@/components/ui/card.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog.tsx";
import { toast } from "sonner";

type BackupTable = "solicitacoes" | "servicos";
type BackupType = "factory" | "manual" | "pre-restore";

interface BackupMetadata {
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

function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminBackupControl() {
  const queryClient = useQueryClient();
  const [snapshotName, setSnapshotName] = useState("");
  const [selectedTables, setSelectedTables] = useState<BackupTable[]>([
    "solicitacoes",
    "servicos",
  ]);
  const [isCreating, setIsCreating] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupMetadata | null>(
    null
  );
  const [restoreTables, setRestoreTables] = useState<BackupTable[]>([
    "solicitacoes",
    "servicos",
  ]);
  const [deleteTarget, setDeleteTarget] = useState<BackupMetadata | null>(null);

  const {
    data: backups = [],
    isLoading,
    refetch,
  } = useQuery<BackupMetadata[]>({
    queryKey: ["admin-backups"],
    queryFn: async () => {
      const res = await fetch("/api/backups", { credentials: "include" });
      const json = await res.json();
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || "Falha ao carregar backups");
      }
      return Array.isArray(json.data) ? json.data : [];
    },
  });

  const toggleCreateTable = (table: BackupTable) => {
    setSelectedTables((prev) =>
      prev.includes(table) ? prev.filter((t) => t !== table) : [...prev, table]
    );
  };

  const toggleRestoreTable = (table: BackupTable) => {
    setRestoreTables((prev) =>
      prev.includes(table) ? prev.filter((t) => t !== table) : [...prev, table]
    );
  };

  const handleCreateBackup = async (type: "factory" | "manual") => {
    const tablesToSave: BackupTable[] =
      type === "factory" ? ["solicitacoes", "servicos"] : selectedTables;

    if (tablesToSave.length === 0) {
      toast.error("Selecione pelo menos uma tabela (Solicitações ou Serviços).");
      return;
    }

    setIsCreating(true);
    try {
      const res = await fetch("/api/backups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          type,
          name:
            type === "factory"
              ? "Backup de Fábrica (Solicitações e Serviços)"
              : snapshotName.trim() || undefined,
          tables: tablesToSave,
        }),
      });
      const json = await res.json();
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || "Erro ao criar backup");
      }
      toast.success(
        type === "factory"
          ? "Backup de fábrica criado com sucesso!"
          : "Snapshot criado com sucesso!"
      );
      if (type === "manual") setSnapshotName("");
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Erro ao criar backup");
    } finally {
      setIsCreating(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    if (restoreTables.length === 0) {
      toast.error("Selecione pelo menos uma tabela para restaurar.");
      return;
    }

    setIsRestoring(true);
    try {
      const res = await fetch(
        `/api/backups/${encodeURIComponent(restoreTarget.id)}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ tables: restoreTables }),
        }
      );
      const json = await res.json();
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || "Erro ao restaurar backup");
      }

      const restored = json?.data?.restored || {};
      toast.success(
        `Restauração concluída! (${restored.solicitacoes ?? 0} solicitações, ${
          restored.servicos ?? 0
        } serviços). Um backup de segurança pré-restauração foi salvo automaticamente.`
      );
      setRestoreTarget(null);
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: ["solicitacoes"] }),
        queryClient.invalidateQueries({ queryKey: ["servicos"] }),
        queryClient.invalidateQueries({ queryKey: ["solicitacoes-diretoria"] }),
        queryClient.invalidateQueries({ queryKey: ["servicos-diretoria"] }),
      ]);
    } catch (err: any) {
      toast.error(err?.message || "Erro ao restaurar backup");
    } finally {
      setIsRestoring(false);
    }
  };

  const handleDeleteBackup = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch(
        `/api/backups/${encodeURIComponent(deleteTarget.id)}`,
        {
          method: "DELETE",
          credentials: "include",
        }
      );
      const json = await res.json();
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error || "Erro ao excluir backup");
      }
      toast.success("Backup removido.");
      setDeleteTarget(null);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Erro ao excluir backup");
    }
  };

  const getTypeBadge = (type: BackupType) => {
    if (type === "factory") {
      return (
        <Badge className="bg-emerald-600 text-white hover:bg-emerald-700">
          Fábrica
        </Badge>
      );
    }
    if (type === "pre-restore") {
      return (
        <Badge variant="outline" className="border-amber-400 text-amber-700">
          Pré-restauração
        </Badge>
      );
    }
    return <Badge variant="secondary">Manual</Badge>;
  };

  return (
    <div className="space-y-6">
      <Card className="p-6 border-slate-200 shadow-sm bg-white">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-slate-100">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Archive className="w-5 h-5 text-blue-600" />
              Sistema de Backup e Restauração de Fábrica
            </h2>
            <p className="text-sm text-slate-600">
              Salve snapshots completos das tabelas{" "}
              <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">
                solicitacoes
              </code>{" "}
              e{" "}
              <code className="bg-slate-100 px-1.5 py-0.5 rounded text-xs">
                servicos
              </code>{" "}
              antes de qualquer implementação para restaurar dados anteriores
              com segurança.
            </p>
          </div>
          <Button
            onClick={() => handleCreateBackup("factory")}
            disabled={isCreating}
            className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
          >
            <ShieldCheck className="w-4 h-4 mr-2" />
            {isCreating ? "Salvando..." : "Criar Backup de Fábrica"}
          </Button>
        </div>

        <div className="pt-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-5 space-y-1.5">
            <Label htmlFor="backup-name">Nome do snapshot manual (opcional)</Label>
            <Input
              id="backup-name"
              placeholder="Ex.: Antes da implementação de categorias"
              value={snapshotName}
              onChange={(e) => setSnapshotName(e.target.value)}
            />
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <Label>Tabelas incluídas</Label>
            <div className="flex items-center gap-4 h-10">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedTables.includes("solicitacoes")}
                  onChange={() => toggleCreateTable("solicitacoes")}
                  className="rounded border-slate-300"
                />
                Solicitações
              </label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedTables.includes("servicos")}
                  onChange={() => toggleCreateTable("servicos")}
                  className="rounded border-slate-300"
                />
                Serviços
              </label>
            </div>
          </div>

          <div className="md:col-span-3 flex justify-end gap-2">
            <Button
              variant="outline"
              onClick={() => refetch()}
              disabled={isLoading}
            >
              <RefreshCw className="w-4 h-4 mr-1.5" />
              Atualizar
            </Button>
            <Button
              onClick={() => handleCreateBackup("manual")}
              disabled={isCreating}
            >
              <Plus className="w-4 h-4 mr-1.5" />
              Novo Snapshot
            </Button>
          </div>
        </div>
      </Card>

      <Card className="p-6 border-slate-200 shadow-sm bg-white">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            Snapshots Salvos ({backups.length})
          </h3>
        </div>

        {isLoading ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            Carregando backups...
          </p>
        ) : backups.length === 0 ? (
          <div className="text-center py-10 text-slate-500 border border-dashed border-slate-200 rounded-lg">
            Nenhum backup salvo ainda. Clique em{" "}
            <strong>Criar Backup de Fábrica</strong> para registrar o estado
            inicial das tabelas.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {backups.map((b) => (
              <div
                key={b.id}
                className="py-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-slate-900">{b.name}</span>
                    {getTypeBadge(b.type)}
                    <span className="text-xs text-slate-400">
                      {formatBytes(b.fileSizeBytes)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500 flex flex-wrap gap-x-4 gap-y-1">
                    <span>
                      Criado em:{" "}
                      {new Date(b.createdAt).toLocaleString("pt-BR")}
                    </span>
                    {b.tables.includes("solicitacoes") && (
                      <span>
                        Solicitações: <strong>{b.counts.solicitacoes}</strong>
                      </span>
                    )}
                    {b.tables.includes("servicos") && (
                      <span>
                        Serviços: <strong>{b.counts.servicos}</strong>
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      window.open(
                        `/api/backups/${encodeURIComponent(b.id)}/download`,
                        "_blank"
                      );
                    }}
                  >
                    <Download className="w-3.5 h-3.5 mr-1.5" />
                    Baixar JSON
                  </Button>
                  <Button
                    size="sm"
                    className="bg-blue-600 hover:bg-blue-700 text-white"
                    onClick={() => {
                      setRestoreTarget(b);
                      setRestoreTables([...b.tables]);
                    }}
                  >
                    <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
                    Restaurar
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-600 hover:text-red-700 hover:bg-red-50"
                    onClick={() => setDeleteTarget(b)}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <AlertDialog
        open={Boolean(restoreTarget)}
        onOpenChange={(open) => {
          if (!open && !isRestoring) setRestoreTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Restaurar snapshot selecionado?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm text-slate-600">
                <p>
                  Você está prestes a restaurar{" "}
                  <strong>{restoreTarget?.name}</strong> no Google Planilhas. Um
                  backup de segurança do estado atual será criado
                  automaticamente antes da restauração.
                </p>
                <div className="p-3 bg-slate-50 rounded-md border border-slate-200 space-y-2">
                  <div className="font-medium text-slate-800 text-xs uppercase">
                    Escolha quais tabelas restaurar:
                  </div>
                  {restoreTarget?.tables.includes("solicitacoes") && (
                    <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                      <input
                        type="checkbox"
                        checked={restoreTables.includes("solicitacoes")}
                        onChange={() => toggleRestoreTable("solicitacoes")}
                      />
                      Solicitações ({restoreTarget.counts.solicitacoes} itens)
                    </label>
                  )}
                  {restoreTarget?.tables.includes("servicos") && (
                    <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                      <input
                        type="checkbox"
                        checked={restoreTables.includes("servicos")}
                        onChange={() => toggleRestoreTable("servicos")}
                      />
                      Serviços ({restoreTarget.counts.servicos} itens)
                    </label>
                  )}
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRestoring}>
              Cancelar
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmRestore();
              }}
              disabled={isRestoring || restoreTables.length === 0}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              {isRestoring ? "Restaurando..." : "Confirmar Restauração"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir backup?</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja excluir o snapshot{" "}
              <strong>{deleteTarget?.name}</strong>? Essa ação remove apenas o
              arquivo de backup local.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteBackup}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Excluir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

