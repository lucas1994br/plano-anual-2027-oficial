import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";

const DIRETORIA_GERENCIAS: Record<string, string[]> = {
  "DG": ["GCFI", "GCON", "GEPE", "GESL", "GSAD"],
  "DE": ["EMAR", "EOBR", "EPRE", "EPRO"],
  "DC": ["CCRC", "CCRF", "CCRR"],
  "DO": ["ODCD", "OCNI", "OCNA", "OCNE", "OCNM", "OCND", "OCNC", "OCNP", "OCNB", "OCSZ", "OCSC", "OCSD", "OCSJ", "OCSI", "OCSU", "OCST"],
  "PR": ["ASCOM", "AUDIT", "PRJ", "PRL", "PRO", "PRR", "UEP", "UTIN"]
};
import { ArrowLeft, Calendar, Save, Shield, Users, Clock, RefreshCw, Plus, FileSpreadsheet, ExternalLink } from "lucide-react";
import { GOOGLE_SPREADSHEET_URL } from "@/lib/googleSheetsClient.ts";
import { PageBreadcrumb } from "../components/layout/PageBreadcrumb";
import { Button } from "../components/ui/button.tsx";
import { Badge } from "../components/ui/badge.tsx";
import { Card } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { Label } from "../components/ui/label.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../components/ui/tabs.tsx";
import { AccessCodeScreen } from "../components/ui/AccessCodeScreen.tsx";
import { AdminBudgetControl } from "../components/features/admin/AdminBudgetControl.tsx";
import { AdminCatalogItemControl } from "../components/features/admin/AdminCatalogItemControl.tsx";
import { AdminServicosControl } from "../components/features/admin/AdminServicosControl.tsx";
import { AdminCategoriaControl } from "../components/features/admin/AdminCategoriaControl.tsx";
import { AdminLogsAtividades } from "../components/features/admin/AdminLogsAtividades.tsx";
import { AdminLogsOrcamentarios } from "../components/features/admin/AdminLogsOrcamentarios.tsx";
import { AdminImportCsv } from "../components/features/admin/AdminImportCsv.tsx";
import { AdminVisaoGeral } from "../components/features/admin/AdminVisaoGeral.tsx";
import { AdminRestricoesControl } from "../components/features/admin/AdminRestricoesControl.tsx";
import { AdminRestApiBuilder } from "../components/features/admin/AdminRestApiBuilder.tsx";
import { AdminBackupControl } from "../components/features/admin/AdminBackupControl.tsx";
import { getDiretoriasComDetalhes, getTodosPeriodos, createPeriodo, updatePeriodo, cleanupDuplicatePeriodos } from "../lib/services.ts";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";

interface Periodo {
  id: string;
  nome: string;
  inicio: string;
  fim: string;
  ativo: boolean;
}

interface Diretoria {
  id: string;
  sigla: string;
  nome: string;
  totalItens: number;
  totalGerencias: number;
}

const AdminPanel = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState("periodos");
  const tabLabels: Record<string, string> = {
    "visao-geral": "Visão Geral",
    periodos: "Períodos e Diretorias",
    orcamento: "Orçamentos",
    catalogo: "Aquisição",
    servicos: "Serviços",
    "importar-csv": "Importar dados",
    logs: "Logs de Atividades",
    "logs-orcamentarios": "Trilha Financeira",
    restricoes: "Restrições",
    "api-rest": "API REST & Power BI",
  };

  const [expandedDir, setExpandedDir] = useState<string | null>(null);
  const [authenticated, setAuthenticated] = useState(false);

  const { data: diretorias = [], isLoading: isLoadingDiretorias } = useQuery({
    queryKey: ["diretorias-detalhes"],
    queryFn: getDiretoriasComDetalhes,
    enabled: authenticated,
  });

  const { data: periodosRaw = [], isLoading: isLoadingPeriodos, refetch: refetchPeriodos } = useQuery({
    queryKey: ["todos-periodos"],
    queryFn: getTodosPeriodos,
    enabled: authenticated,
    staleTime: 0,
    gcTime: 0,
  });

  const periodos = periodosRaw as unknown as Periodo[];

  const [novoPeriodo, setNovoPeriodo] = useState({ nome: "", inicio: "", fim: "" });
  const [isCreatingPeriodo, setIsCreatingPeriodo] = useState(false);
  const [editingPeriodoId, setEditingPeriodoId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ nome: "", inicio: "", fim: "" });
  const [isUpdatingPeriodo, setIsUpdatingPeriodo] = useState(false);

  useEffect(() => {
    if (authenticated) {
      queryClient.refetchQueries({ queryKey: ["todos-periodos"] });
      queryClient.refetchQueries({ queryKey: ["diretorias-detalhes"] });
    }
  }, [authenticated, queryClient]);

  const handleAddPeriodo = async () => {
    if (!novoPeriodo.nome || !novoPeriodo.inicio || !novoPeriodo.fim) {
      toast.error("Preencha todos os campos do período.");
      return;
    }
    
    const inicioDate = new Date(novoPeriodo.inicio);
    const fimDate = new Date(novoPeriodo.fim);
    
    if (inicioDate >= fimDate) {
      toast.error("A data de fim deve ser posterior à data de início.");
      return;
    }

    setIsCreatingPeriodo(true);
    try {
      await createPeriodo({
        nome: novoPeriodo.nome,
        inicio: novoPeriodo.inicio,
        fim: novoPeriodo.fim,
      });
      setNovoPeriodo({ nome: "", inicio: "", fim: "" });
      await refetchPeriodos();
      toast.success("Período criado com sucesso!");
    } catch (error) {
      console.error("Erro ao criar período:", error);
      toast.error("Erro ao criar período.");
    } finally {
      setIsCreatingPeriodo(false);
    }
  };

  const handleStartEditPeriodo = (periodo: Periodo) => {
    setEditingPeriodoId(periodo.id);
    setEditForm({
      nome: periodo.nome,
      inicio: periodo.inicio,
      fim: periodo.fim,
    });
  };

  const handleSaveEditPeriodo = async () => {
    if (!editingPeriodoId) return;
    
    const inicioDate = new Date(editForm.inicio);
    const fimDate = new Date(editForm.fim);
    
    if (inicioDate >= fimDate) {
      toast.error("A data de fim deve ser posterior à data de início.");
      return;
    }

    setIsUpdatingPeriodo(true);
    try {
      await updatePeriodo(editingPeriodoId, editForm);
      await queryClient.invalidateQueries({ queryKey: ["todos-periodos"] });
      await refetchPeriodos();
      setEditingPeriodoId(null);
      toast.success("Período atualizado com sucesso!");
    } catch (error) {
      console.error("Erro ao atualizar período:", error);
      const message = error instanceof Error ? error.message : "Erro ao atualizar período.";
      toast.error(message);
    } finally {
      setIsUpdatingPeriodo(false);
    }
  };

  const handleCleanupPeriodos = async () => {
    try {
      await cleanupDuplicatePeriodos();
      toast.success("Períodos limpos! Recarregando...");
      setTimeout(() => {
        queryClient.clear();
        globalThis.location.reload();
      }, 1000);
    } catch (error) {
      console.error("Erro ao limpar períodos:", error);
      toast.error("Erro ao limpar períodos.");
    }
  };

  if (!authenticated) {
    return (
      <AccessCodeScreen
        title="Administração do Sistema"
        subtitle="Controle de períodos e configurações"
        gradientClass="from-gray-800 to-gray-950"
        icon="⚙️"
        onAccessGranted={() => setAuthenticated(true)}
        onBack={() => navigate("/")}
        scope="admin"
      />
    );
  }

  const periodoAtivo = periodos.find((p: Periodo) => p.ativo);

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-blue-100 relative">
      <div
        className="fixed inset-0 flex items-center justify-center pointer-events-none z-0"
        style={{ top: "200px" }}
      >
        <img
          src="/assets/images/caema-logo.png"
          alt="CAEMA"
          className="w-full max-w-3xl opacity-[0.08]"
        />
      </div>
      <div className="relative z-10">
        <PageBreadcrumb
          onBack={() => navigate("/")}
          onHome={() => navigate("/")}
          crumbs={[
            { label: "Administrador" },
            { label: tabLabels[activeTab], isActive: true }
          ]}
        />

        <div className="bg-gradient-to-r from-gray-800 to-gray-950 px-6 py-6">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="bg-white/20 p-3 rounded-lg">
                <Shield className="h-8 w-8 text-white" />
              </div>
              <div>
                <h1 className="text-xl font-bold text-white">Painel Administrativo</h1>
                <p className="text-white/80 text-sm">Controle de períodos, acessos e configurações do PAC 2027</p>
              </div>
            </div>
            <a
              href={GOOGLE_SPREADSHEET_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium text-emerald-100 bg-emerald-950/70 hover:bg-emerald-900/90 border border-emerald-500/40 rounded-lg transition-colors shadow-sm"
              title="Abrir Planilha Google Oficial (PAC 2027)"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-400" />
              <span>Planilha Google Oficial</span>
              <ExternalLink className="h-3.5 w-3.5 text-emerald-300 opacity-70" />
            </a>
          </div>
        </div>

        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="mb-5 flex flex-wrap lg:flex-nowrap items-center justify-start lg:justify-between w-full h-auto p-1 gap-1 bg-slate-100/90 border border-slate-200/80 rounded-xl overflow-x-auto">
              <TabsTrigger value="visao-geral" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Visão Geral</TabsTrigger>
              <TabsTrigger value="periodos" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Períodos e Diretorias</TabsTrigger>
              <TabsTrigger value="orcamento" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Orçamentos</TabsTrigger>
              <TabsTrigger value="catalogo" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Aquisição</TabsTrigger>
              <TabsTrigger value="servicos" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Serviços</TabsTrigger>
              <TabsTrigger value="categoria" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Categoria</TabsTrigger>
              <TabsTrigger value="importar-csv" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Importar dados</TabsTrigger>
              <TabsTrigger value="logs" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Logs de Atividades</TabsTrigger>
              <TabsTrigger value="logs-orcamentarios" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Trilha Financeira</TabsTrigger>
              <TabsTrigger value="restricoes" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm">Restrições</TabsTrigger>
              <TabsTrigger value="api-rest" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm text-indigo-700 font-medium">API REST & Power BI</TabsTrigger>
              <TabsTrigger value="backup" className="text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 shrink-0 data-[state=active]:bg-white data-[state=active]:font-semibold data-[state=active]:shadow-sm text-emerald-700 font-medium">Backup</TabsTrigger>
            </TabsList>

            <TabsContent value="visao-geral">
              <AdminVisaoGeral />
            </TabsContent>

            <TabsContent value="periodos" className="space-y-6">
              <Card className="p-6 card-shadow">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
                  <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-primary" />
                    Período Ativo
                  </h2>
                  <div className="flex gap-2">
                    <Button 
                      size="sm" 
                      variant="outline"
                      onClick={() => {
                        refetchPeriodos();
                        queryClient.refetchQueries({ queryKey: ["diretorias-detalhes"] });
                        toast.success("Dados recarregados!");
                      }}
                      className="gap-1"
                    >
                      <RefreshCw className="h-4 w-4" />
                      Atualizar
                    </Button>
                    {periodos.length > 1 && (
                      <Button 
                        size="sm" 
                        variant="destructive"
                        onClick={handleCleanupPeriodos}
                      >
                        Limpar {periodos.length} períodos
                      </Button>
                    )}
                  </div>
                </div>

                {isLoadingPeriodos ? (
                  <div className="text-center text-muted-foreground py-4">Carregando período...</div>
                ) : periodos.length === 0 ? (
                  <div className="text-center text-muted-foreground py-4">Nenhum período ativo.</div>
                ) : (
                  <>
                    {periodoAtivo && (
                      <div className="p-4 rounded-lg border-2 border-success/20 bg-success/5">
                        {editingPeriodoId === periodoAtivo.id ? (
                          <div className="space-y-4">
                            <div>
                              <Label htmlFor="edit-nome" className="text-sm">Nome do Período</Label>
                              <Input
                                id="edit-nome"
                                value={editForm.nome}
                                onChange={(e) => setEditForm({ ...editForm, nome: e.target.value })}
                                className="mt-1"
                              />
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div>
                                <Label htmlFor="edit-inicio" className="text-sm">Data Início</Label>
                                <Input
                                  id="edit-inicio"
                                  type="date"
                                  value={editForm.inicio}
                                  onChange={(e) => setEditForm({ ...editForm, inicio: e.target.value })}
                                  className="mt-1"
                                />
                              </div>
                              <div>
                                <Label htmlFor="edit-fim" className="text-sm">Data Fim</Label>
                                <Input
                                  id="edit-fim"
                                  type="date"
                                  value={editForm.fim}
                                  onChange={(e) => setEditForm({ ...editForm, fim: e.target.value })}
                                  className="mt-1"
                                />
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <Button 
                                size="sm"
                                onClick={handleSaveEditPeriodo}
                                disabled={isUpdatingPeriodo}
                                className="gap-2"
                              >
                                <Save className="h-4 w-4" />
                                {isUpdatingPeriodo ? "Salvando..." : "Salvar"}
                              </Button>
                              <Button 
                                size="sm"
                                variant="outline"
                                onClick={() => setEditingPeriodoId(null)}
                              >
                                Cancelar
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-lg text-foreground">{periodoAtivo.nome}</p>
                              <p className="text-sm text-muted-foreground mt-2">
                                <Clock className="h-4 w-4 inline mr-2" />
                                {(() => {
                                  try {
                                    const d1 = new Date((periodoAtivo.inicio || "").split("T")[0] + "T12:00:00");
                                    const d2 = new Date((periodoAtivo.fim || "").split("T")[0] + "T12:00:00");
                                    const s1 = isNaN(d1.getTime()) ? (periodoAtivo.inicio || "-") : format(d1, "dd 'de' MMMM 'de' yyyy", { locale: ptBR });
                                    const s2 = isNaN(d2.getTime()) ? (periodoAtivo.fim || "-") : format(d2, "dd 'de' MMMM 'de' yyyy", { locale: ptBR });
                                    return `${s1} até ${s2}`;
                                  } catch {
                                    return `${periodoAtivo.inicio || "-"} até ${periodoAtivo.fim || "-"}`;
                                  }
                                })()}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Badge className="bg-success text-success-foreground">Ativo</Badge>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleStartEditPeriodo(periodoAtivo)}
                              >
                                Editar
                              </Button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </Card>

              <Card className="p-6 card-shadow">
                <h2 className="text-lg font-semibold text-foreground flex items-center gap-2 mb-4">
                  <Plus className="h-5 w-5 text-primary" />
                  Adicionar Novo Período
                </h2>
                
                <div className="space-y-4">
                  <div>
                    <Label htmlFor="add-nome">Nome do Período</Label>
                    <Input
                      id="add-nome"
                      placeholder="Ex: PAC 2028 - Preenchimento Anual"
                      value={novoPeriodo.nome}
                      onChange={(e) => setNovoPeriodo({ ...novoPeriodo, nome: e.target.value })}
                    />
                  </div>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="add-inicio">Data de Início</Label>
                      <Input
                        id="add-inicio"
                        type="date"
                        value={novoPeriodo.inicio}
                        onChange={(e) => setNovoPeriodo({ ...novoPeriodo, inicio: e.target.value })}
                      />
                    </div>
                    <div>
                      <Label htmlFor="add-fim">Data de Término</Label>
                      <Input
                        id="add-fim"
                        type="date"
                        value={novoPeriodo.fim}
                        onChange={(e) => setNovoPeriodo({ ...novoPeriodo, fim: e.target.value })}
                      />
                    </div>
                  </div>

                  <Button
                    onClick={handleAddPeriodo}
                    disabled={isCreatingPeriodo || !novoPeriodo.nome || !novoPeriodo.inicio || !novoPeriodo.fim}
                    className="w-full"
                  >
                    {isCreatingPeriodo ? "Criando..." : "Criar Período"}
                  </Button>
                </div>
              </Card>

              <Card className="p-6 card-shadow">
                <h2 className="text-lg font-semibold text-foreground flex items-center gap-2 mb-4">
                  <Users className="h-5 w-5 text-primary" />
                  Visão Geral das Diretorias
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {isLoadingDiretorias ? (
                    <div className="col-span-full text-center text-muted-foreground">Carregando diretorias...</div>
                  ) : diretorias.length === 0 ? (
                    <div className="col-span-full text-center text-muted-foreground">Nenhuma diretoria encontrada.</div>
                  ) : (
                    diretorias.map((dir: Diretoria) => (
                      <React.Fragment key={dir.sigla}>
                        <div 
                          className={`flex items-center gap-3 p-4 rounded-lg border bg-card hover:shadow-md hover:border-primary/50 transition-all cursor-pointer group ${expandedDir === dir.sigla ? 'ring-2 ring-primary border-primary' : ''}`}
                          onClick={() => setExpandedDir(expandedDir === dir.sigla ? null : dir.sigla)}
                          >
                            <span className="text-2xl group-hover:scale-110 transition-transform">📋</span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <Badge variant="outline" className="text-xs font-bold">{dir.sigla}</Badge>
                              </div>
                              <p className="text-xs text-muted-foreground truncate mt-0.5">{dir.nome}</p>
                              <div className="flex gap-3 mt-2 text-xs font-medium">
                                <span className="text-primary">{dir.totalItens} itens</span>
                                <span className="text-blue-600">{dir.totalGerencias} gerências</span>
                              </div>
                            </div>
                          </div>

                        {expandedDir === dir.sigla && (
                          <div className="col-span-full grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 p-4 bg-slate-50/80 rounded-xl border border-slate-200 mt-2 animate-in fade-in slide-in-from-top-2">
                            <div className="col-span-full flex items-center justify-between mb-1">
                               <span className="text-sm font-semibold text-slate-700">
                                 Gerências ({dir.sigla})
                               </span>
                            </div>
                            {(DIRETORIA_GERENCIAS[dir.sigla] || ["Geral"]).map(ger => (
                              <div 
                                key={ger} 
                                className="flex flex-col items-center justify-center gap-2 p-4 rounded-xl border bg-white shadow-sm transition-all text-center"
                              >
                                <Badge variant="outline" className="text-indigo-700 bg-indigo-50 border-indigo-200 text-sm font-bold transition-colors">
                                  {ger.split(" - ")[0]}
                                </Badge>
                                <span className="text-[10px] text-slate-500 line-clamp-2">
                                  {ger.includes(" - ") ? ger.split(" - ")[1] : "Gerência Geral"}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </React.Fragment>
                    ))
                  )}
                </div>
              </Card>
            </TabsContent>

            <TabsContent value="orcamento">
              <AdminBudgetControl
                diretorias={diretorias.map((dir: Diretoria) => ({
                  id: dir.id,
                  sigla: dir.sigla,
                  nome: dir.nome,
                }))}
              />
            </TabsContent>

            <TabsContent value="catalogo">
              <AdminCatalogItemControl />
            </TabsContent>

            <TabsContent value="servicos">
              <AdminServicosControl />
            </TabsContent>

            <TabsContent value="categoria">
              <AdminCategoriaControl />
            </TabsContent>

            <TabsContent value="importar-csv">
              <AdminImportCsv />
            </TabsContent>

            <TabsContent value="logs">
              <AdminLogsAtividades />
            </TabsContent>

            <TabsContent value="logs-orcamentarios">
              <AdminLogsOrcamentarios />
            </TabsContent>

            <TabsContent value="restricoes">
              <AdminRestricoesControl defaultPeriodoId={periodoAtivo?.id} />
            </TabsContent>

            <TabsContent value="api-rest">
              <AdminRestApiBuilder />
            </TabsContent>

            <TabsContent value="backup">
              <AdminBackupControl />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
};

export default AdminPanel;