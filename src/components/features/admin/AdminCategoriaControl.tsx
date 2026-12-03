import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Tags, Plus, Search, Pencil, AlertTriangle, Loader2, CheckSquare, Layers } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import getItensCatalogo, {
  cadastrarCategoriaPersonalizada,
  getCategoriasPersonalizadas,
  getPeriodosAtivos,
  getServicosByPeriodo,
  getServicosCatalogo,
  getSolicitacoesByPeriodo,
  updateAquisicaoCategoriaBulk,
  updateAquisicaoUnidadeBulk,
  updateServicosCategoriaBulk,
  updateServicosUnidadeBulk,
} from "@/lib/services";
import { UNIDADES_ITEM_PREDEFINIDAS } from "@/lib/catalogMetadata";
import {
  buildCategoriaSummaries,
  CategoriaModuloScope,
  findInconsistentCategoriaGroups,
  isNovoServicoRecord,
  normalizeCategoriaKey,
} from "@/lib/categoriaAdmin";

export function AdminCategoriaControl() {
  const queryClient = useQueryClient();

  const [modulo, setModulo] = useState<CategoriaModuloScope>("aquisicao");
  const [atributo, setAtributo] = useState<"categorias" | "unidades">("categorias");
  const [visao, setVisao] = useState<"categorias" | "itens">("categorias");
  const [searchTerm, setSearchTerm] = useState("");
  const [filterCategoriaItem, setFilterCategoriaItem] = useState<string>("todas");

  const [selectedCategories, setSelectedCategories] = useState<Set<string>>(new Set());
  const [selectedItemKeys, setSelectedItemKeys] = useState<Set<string>>(new Set());

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"categoria" | "itens">("categoria");
  const [modalSourceCategories, setModalSourceCategories] = useState<string[]>([]);
  const [modalTargetCategoria, setModalTargetCategoria] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [newCategoriaNome, setNewCategoriaNome] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const { data: periodos = [] } = useQuery<any[]>({
    queryKey: ["periodos-ativos"],
    queryFn: getPeriodosAtivos,
    staleTime: 5 * 60 * 1000,
  });

  const periodoAtivoId = useMemo(() => {
    const ativo = periodos.find((p: any) => p.ativo) || periodos[0];
    return ativo?.id ? String(ativo.id) : "";
  }, [periodos]);

  const { data: catalogoAquisicao = [], isLoading: isLoadingCatalogoAq } = useQuery<any[]>({
    queryKey: ["itens-catalogo"],
    queryFn: getItensCatalogo,
    staleTime: 2 * 60 * 1000,
  });

  const { data: solicitacoesPeriodo = [], isLoading: isLoadingSols } = useQuery<any[]>({
    queryKey: ["solicitacoes-periodo-admin-cat", periodoAtivoId],
    queryFn: () => (periodoAtivoId ? getSolicitacoesByPeriodo({ periodoId: periodoAtivoId }) : Promise.resolve([])),
    enabled: Boolean(periodoAtivoId),
    staleTime: 60 * 1000,
  });

  const { data: catalogoServicos = [], isLoading: isLoadingCatalogoServ } = useQuery<any[]>({
    queryKey: ["servicos-catalogo"],
    queryFn: getServicosCatalogo,
    staleTime: 2 * 60 * 1000,
  });

  const { data: servicosPeriodo = [], isLoading: isLoadingServs } = useQuery<any[]>({
    queryKey: ["servicos-periodo-admin-cat", periodoAtivoId],
    queryFn: () => (periodoAtivoId ? getServicosByPeriodo({ periodoId: periodoAtivoId }) : Promise.resolve([])),
    enabled: Boolean(periodoAtivoId),
    staleTime: 60 * 1000,
  });

  const { data: categoriasPersonalizadas = [] } = useQuery({
    queryKey: ["categorias-personalizadas"],
    queryFn: getCategoriasPersonalizadas,
    staleTime: 60 * 1000,
  });

  const aquisicaoItemsList = useMemo(() => {
    const seen = new Set<number>();
    return (catalogoAquisicao || []).filter((item: any) => {
      const cod = Number(item.codigo);
      if (!Number.isNaN(cod) && cod > 0) {
        if (seen.has(cod)) return false;
        seen.add(cod);
      }
      return true;
    });
  }, [catalogoAquisicao]);

  const servicosExistentesCatalog = useMemo(
    () => (catalogoServicos || []).filter((s: any) => !isNovoServicoRecord(s)),
    [catalogoServicos]
  );

  const novosServicosCatalog = useMemo(
    () => (catalogoServicos || []).filter((s: any) => isNovoServicoRecord(s)),
    [catalogoServicos]
  );

  const servicosExistentesPeriodo = useMemo(
    () => (servicosPeriodo || []).filter((s: any) => !isNovoServicoRecord(s)),
    [servicosPeriodo]
  );

  const novosServicosPeriodo = useMemo(
    () => (servicosPeriodo || []).filter((s: any) => isNovoServicoRecord(s)),
    [servicosPeriodo]
  );

  const currentCatalogItems = useMemo(() => {
    if (modulo === "aquisicao") return aquisicaoItemsList;
    if (modulo === "servicos_existentes") return servicosExistentesCatalog;
    return novosServicosCatalog;
  }, [modulo, aquisicaoItemsList, servicosExistentesCatalog, novosServicosCatalog]);

  const currentRecords = useMemo(() => {
    if (modulo === "aquisicao") return solicitacoesPeriodo;
    if (modulo === "servicos_existentes") return servicosExistentesPeriodo;
    return novosServicosPeriodo;
  }, [modulo, solicitacoesPeriodo, servicosExistentesPeriodo, novosServicosPeriodo]);

  const categorySummaries = useMemo(() => {
    const extractField = (r: any) => {
      if (atributo === "unidades") {
        return modulo === "aquisicao"
          ? r.unidade
          : r.unidade_demandante ?? r.unidadeDemandante;
      }
      return modulo === "aquisicao"
        ? r.categoria
        : r.tipo_contratacao ?? r.tipoContratacao;
    };
    const catalogCategories = currentCatalogItems.map(extractField);
    const recordCategories = currentRecords.map(extractField);
    const baseSummaries = buildCategoriaSummaries({ catalogCategories, recordCategories });

    const existingNames = new Set(baseSummaries.map((s) => s.nome.trim().toUpperCase()));
    const customForScope = (categoriasPersonalizadas || []).filter(
      (c) => c.modulo === modulo && c.atributo === atributo && !existingNames.has(c.nome.trim().toUpperCase())
    );

    if (customForScope.length === 0) return baseSummaries;

    return [
      ...baseSummaries,
      ...customForScope.map((c) => ({
        nome: c.nome,
        catalogoCount: 0,
        registrosCount: 0,
        totalCount: 0,
      })),
    ].sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  }, [currentCatalogItems, currentRecords, modulo, atributo, categoriasPersonalizadas]);

  const inconsistentGroups = useMemo(
    () => findInconsistentCategoriaGroups(categorySummaries),
    [categorySummaries]
  );

  const filteredCategorySummaries = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return categorySummaries;
    return categorySummaries.filter((c) => c.nome.toLowerCase().includes(term));
  }, [categorySummaries, searchTerm]);

  const normalizedDisplayItems = useMemo(() => {
    const emptyLabel = atributo === "unidades" ? "Sem unidade" : modulo === "aquisicao" ? "Sem categoria" : "Sem tipo";

    if (modulo === "aquisicao") {
      return currentCatalogItems.map((item: any, idx: number) => {
        const code = item.codigo;
        const title = item.descricao;
        const rawField = atributo === "unidades" ? item.unidade : item.categoria;
        const category = String(rawField || "").trim() || emptyLabel;
        const key = String(item.id || `${code}-${idx}`);
        return {
          key,
          id: item.id ? String(item.id) : undefined,
          code: Number(code) || 0,
          title: String(title || "Sem descrição"),
          category,
          origemLabel: "Catálogo",
        };
      });
    }

    const seenIds = new Set<string>();
    const combined: Array<{
      key: string;
      id?: string;
      code: number;
      title: string;
      category: string;
      origemLabel: string;
    }> = [];

    const extractServField = (item: any) =>
      atributo === "unidades"
        ? item.unidade_demandante ?? item.unidadeDemandante
        : item.tipo_contratacao ?? item.tipoContratacao;

    currentCatalogItems.forEach((item: any, idx: number) => {
      const id = item.id ? String(item.id) : undefined;
      if (id) seenIds.add(id);
      const code = Number(item.item) || 0;
      const category = String(extractServField(item) || "").trim() || emptyLabel;
      combined.push({
        key: id ? `cat-${id}` : `cat-${code}-${idx}`,
        id,
        code,
        title: String(item.objeto || "Sem objeto"),
        category,
        origemLabel: "Catálogo",
      });
    });

    currentRecords.forEach((item: any, idx: number) => {
      const id = item.id ? String(item.id) : undefined;
      if (id && seenIds.has(id)) return;
      if (id) seenIds.add(id);
      const code = Number(item.item) || 0;
      const category = String(extractServField(item) || "").trim() || emptyLabel;
      combined.push({
        key: id ? `reg-${id}` : `reg-${code}-${idx}`,
        id,
        code,
        title: String(item.objeto || "Sem objeto"),
        category,
        origemLabel: item.diretoriaSigla ? `Diretoria ${item.diretoriaSigla}` : "Solicitação",
      });
    });

    return combined;
  }, [currentCatalogItems, currentRecords, modulo, atributo]);

  const filteredDisplayItems = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return normalizedDisplayItems.filter((item) => {
      if (filterCategoriaItem !== "todas" && item.category !== filterCategoriaItem) return false;
      if (!term) return true;
      return (
        String(item.code).includes(term) ||
        item.title.toLowerCase().includes(term) ||
        item.category.toLowerCase().includes(term)
      );
    });
  }, [normalizedDisplayItems, searchTerm, filterCategoriaItem]);

  const handleChangeModulo = (next: CategoriaModuloScope) => {
    setModulo(next);
    setSelectedCategories(new Set());
    setSelectedItemKeys(new Set());
    setFilterCategoriaItem("todas");
    setSearchTerm("");
  };

  const handleChangeAtributo = (next: "categorias" | "unidades") => {
    setAtributo(next);
    setSelectedCategories(new Set());
    setSelectedItemKeys(new Set());
    setFilterCategoriaItem("todas");
    setSearchTerm("");
  };

  const openModalForCategories = (cats: string[], suggestedTarget = "") => {
    setModalMode("categoria");
    setModalSourceCategories(cats);
    setModalTargetCategoria(suggestedTarget || (cats.length === 1 ? cats[0] : ""));
    setModalOpen(true);
  };

  const openModalForItems = (keys?: Set<string>) => {
    const targetKeys = keys || selectedItemKeys;
    if (targetKeys.size === 0) return;
    setModalMode("itens");
    setModalSourceCategories([]);
    setModalTargetCategoria("");
    setModalOpen(true);
  };

  const handleConfirmChange = async () => {
    const target = modalTargetCategoria.trim();
    if (!target) {
      toast.error("Informe ou selecione a categoria de destino.");
      return;
    }

    setIsSaving(true);
    try {
      if (modulo === "aquisicao") {
        if (atributo === "unidades") {
          if (modalMode === "categoria") {
            const res = await updateAquisicaoUnidadeBulk({
              sourceUnidades: modalSourceCategories,
              targetUnidade: target,
            });
            toast.success(
              `Unidade alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.solicitacoesUpdated} em solicitações).`
            );
            setSelectedCategories(new Set());
          } else {
            const selected = normalizedDisplayItems.filter((i) => selectedItemKeys.has(i.key));
            const res = await updateAquisicaoUnidadeBulk({
              itemIds: selected.map((i) => i.id).filter((id): id is string => Boolean(id)),
              codigos: selected.map((i) => i.code).filter((c) => c > 0),
              targetUnidade: target,
            });
            toast.success(
              `Unidade de ${selected.length} item(ns) alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.solicitacoesUpdated} em solicitações).`
            );
            setSelectedItemKeys(new Set());
          }
        } else if (modalMode === "categoria") {
          const res = await updateAquisicaoCategoriaBulk({
            sourceCategories: modalSourceCategories,
            targetCategoria: target,
          });
          toast.success(
            `Categoria alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.solicitacoesUpdated} em solicitações).`
          );
          setSelectedCategories(new Set());
        } else {
          const selected = normalizedDisplayItems.filter((i) => selectedItemKeys.has(i.key));
          const res = await updateAquisicaoCategoriaBulk({
            itemIds: selected.map((i) => i.id).filter((id): id is string => Boolean(id)),
            codigos: selected.map((i) => i.code).filter((c) => c > 0),
            targetCategoria: target,
          });
          toast.success(
            `Categoria de ${selected.length} item(ns) alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.solicitacoesUpdated} em solicitações).`
          );
          setSelectedItemKeys(new Set());
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["itens-catalogo"] }),
          queryClient.invalidateQueries({ queryKey: ["solicitacoes"] }),
          queryClient.invalidateQueries({ queryKey: ["solicitacoes-diretoria"] }),
          queryClient.invalidateQueries({ queryKey: ["solicitacoes-periodo-admin-cat"] }),
          queryClient.invalidateQueries({ queryKey: ["categoria-budget-owners"] }),
        ]);
      } else {
        const scope = modulo === "novos_servicos" ? "novos" : "existentes";
        if (atributo === "unidades") {
          if (modalMode === "categoria") {
            const res = await updateServicosUnidadeBulk({
              scope,
              sourceUnidades: modalSourceCategories,
              targetUnidade: target,
            });
            toast.success(
              `Unidade demandante alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.servicosUpdated} em serviços).`
            );
            setSelectedCategories(new Set());
          } else {
            const selected = normalizedDisplayItems.filter((i) => selectedItemKeys.has(i.key));
            const res = await updateServicosUnidadeBulk({
              scope,
              servicoIds: selected.map((i) => i.id).filter((id): id is string => Boolean(id)),
              itemNumbers: selected.map((i) => i.code).filter((c) => c > 0),
              targetUnidade: target,
            });
            toast.success(
              `Unidade demandante de ${selected.length} serviço(s) alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.servicosUpdated} em serviços).`
            );
            setSelectedItemKeys(new Set());
          }
        } else if (modalMode === "categoria") {
          const res = await updateServicosCategoriaBulk({
            scope,
            sourceCategories: modalSourceCategories,
            targetCategoria: target,
          });
          toast.success(
            `Categoria alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.servicosUpdated} em serviços).`
          );
          setSelectedCategories(new Set());
        } else {
          const selected = normalizedDisplayItems.filter((i) => selectedItemKeys.has(i.key));
          const res = await updateServicosCategoriaBulk({
            scope,
            servicoIds: selected.map((i) => i.id).filter((id): id is string => Boolean(id)),
            itemNumbers: selected.map((i) => i.code).filter((c) => c > 0),
            targetCategoria: target,
          });
          toast.success(
            `Categoria de ${selected.length} serviço(s) alterada para "${target}" (${res.catalogUpdated} no catálogo, ${res.servicosUpdated} em serviços).`
          );
          setSelectedItemKeys(new Set());
        }

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ["servicos-catalogo"] }),
          queryClient.invalidateQueries({ queryKey: ["servicos"] }),
          queryClient.invalidateQueries({ queryKey: ["servicos-diretoria"] }),
          queryClient.invalidateQueries({ queryKey: ["servicos-periodo-admin-cat"] }),
        ]);
      }

      setModalOpen(false);
    } catch (err: any) {
      console.error("Erro ao alterar categoria:", err);
      toast.error(err?.message || "Erro ao atualizar categoria.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleCreateCategoria = async () => {
    const nome = newCategoriaNome.trim();
    if (!nome) {
      toast.error(`Informe o nome da nova ${fieldLabel.toLowerCase()}.`);
      return;
    }

    const key = normalizeCategoriaKey(nome);
    const duplicada = categorySummaries.find((c) => normalizeCategoriaKey(c.nome) === key);
    if (duplicada) {
      toast.error(`Já existe um registro equivalente cadastrado: "${duplicada.nome}".`);
      return;
    }

    setIsCreating(true);
    try {
      await cadastrarCategoriaPersonalizada({
        nome,
        modulo,
        atributo,
      });
      await queryClient.invalidateQueries({ queryKey: ["categorias-personalizadas"] });
      toast.success(`${fieldLabel} "${nome}" cadastrada com sucesso!`);
      setNewCategoriaNome("");
      setCreateModalOpen(false);
    } catch (err: any) {
      console.error("Erro ao cadastrar categoria:", err);
      toast.error(err?.message || `Erro ao cadastrar ${fieldLabel.toLowerCase()}.`);
    } finally {
      setIsCreating(false);
    }
  };

  const isLoading = isLoadingCatalogoAq || isLoadingSols || isLoadingCatalogoServ || isLoadingServs;
  const isServicosModulo = modulo !== "aquisicao";
  const fieldLabel =
    atributo === "unidades"
      ? isServicosModulo
        ? "Unidade Demandante"
        : "Unidade"
      : isServicosModulo
      ? "Tipo de Contratação"
      : "Categoria";
  const availableCategories = useMemo(() => {
    const base = categorySummaries
      .map((c) => c.nome)
      .filter((n) => n !== "Sem categoria" && n !== "Sem tipo" && n !== "Sem unidade");
    if (atributo === "unidades") {
      if (!isServicosModulo) {
        return Array.from(new Set([...UNIDADES_ITEM_PREDEFINIDAS, ...base]));
      }
      return base;
    }
    if (!isServicosModulo) return base;
    const defaults =
      modulo === "novos_servicos"
        ? ["Novo", "Contínuo", "Outros"]
        : ["Renovação", "Prorrogação", "Contínuo", "Outros"];
    return Array.from(new Set([...defaults, ...base]));
  }, [categorySummaries, isServicosModulo, modulo, atributo]);

  const moduloLabel =
    modulo === "aquisicao"
      ? "Aquisição"
      : modulo === "servicos_existentes"
      ? "Serviços Existentes"
      : "Novos Serviços";

  return (
    <div className="space-y-6">
      {/* Card de ação principal (inspirado nas imagens 2 e 3) */}
      <Card className="p-5 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Tags className="h-5 w-5 text-blue-600" />
            Padronização e Alteração de Categorias e Unidades
          </h2>
          <p className="text-sm text-muted-foreground">
            Corrija e padronize categorias, tipos de contratação e unidades para Aquisição, Serviços Existentes e Novos Serviços. As alterações atualizam o catálogo, solicitações das Diretorias/Gerências e o banco de dados.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            className="border-blue-300 text-blue-700 hover:bg-blue-50 gap-1.5"
            onClick={() => {
              setNewCategoriaNome("");
              setCreateModalOpen(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Cadastrar {fieldLabel}
          </Button>
          <Button
            className="bg-blue-600 hover:bg-blue-700 text-white gap-1.5"
            onClick={() => {
              if (visao === "itens" && selectedItemKeys.size > 0) {
                openModalForItems();
              } else {
                openModalForCategories(Array.from(selectedCategories));
              }
            }}
          >
            <Pencil className="h-4 w-4" />
            Alterar {fieldLabel}
          </Button>
        </div>
      </Card>

      {/* Seletor de módulo */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button
            variant={modulo === "aquisicao" ? "default" : "outline"}
            size="sm"
            onClick={() => handleChangeModulo("aquisicao")}
            className="gap-1.5"
          >
            <Layers className="h-4 w-4" />
            Aquisição ({aquisicaoItemsList.length})
          </Button>
          <Button
            variant={modulo === "servicos_existentes" ? "default" : "outline"}
            size="sm"
            onClick={() => handleChangeModulo("servicos_existentes")}
            className="gap-1.5"
          >
            Serviços Existentes ({servicosExistentesCatalog.length})
          </Button>
          <Button
            variant={modulo === "novos_servicos" ? "default" : "outline"}
            size="sm"
            onClick={() => handleChangeModulo("novos_servicos")}
            className="gap-1.5"
          >
            Novos Serviços ({novosServicosCatalog.length})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5">
            <Button
              variant={atributo === "categorias" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => handleChangeAtributo("categorias")}
            >
              Categorias
            </Button>
            <Button
              variant={atributo === "unidades" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => handleChangeAtributo("unidades")}
            >
              Unidades
            </Button>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className={visao === "categorias" ? "bg-secondary" : ""}
            onClick={() => setVisao("categorias")}
          >
            Por {fieldLabel} ({categorySummaries.length})
          </Button>
          <Button
            variant={visao === "itens" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setVisao("itens")}
          >
            {isServicosModulo ? `Por Serviço (${normalizedDisplayItems.length})` : `Por Item (${normalizedDisplayItems.length})`}
          </Button>
        </div>
      </div>

      {/* Alerta de variações inconsistentes (ex.: com/sem acento) */}
      {inconsistentGroups.length > 0 && (
        <Card className="p-4 border-amber-300 bg-amber-50/70 space-y-2">
          <div className="flex items-center gap-2 text-amber-900 font-medium text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            Foram detectadas {inconsistentGroups.length} variação(ões) de categoria com grafia diferente (ex.: acentuação/maiúsculas):
          </div>
          <div className="flex flex-wrap gap-2">
            {inconsistentGroups.map((group, idx) => (
              <div
                key={idx}
                className="flex items-center gap-2 bg-white border border-amber-200 rounded-md px-2.5 py-1 text-xs"
              >
                <span className="text-slate-700">
                  {group.map((g) => `"${g.nome}" (${g.totalCount})`).join(" / ")}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-6 px-2 text-xs border-amber-300 text-amber-900 hover:bg-amber-100"
                  onClick={() =>
                    openModalForCategories(
                      group.map((g) => g.nome),
                      group[0]?.nome || ""
                    )
                  }
                >
                  Padronizar
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Filtros e barra de ação em lote */}
      <Card className="p-4 card-shadow space-y-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="relative flex-1 max-w-md">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={
                visao === "categorias"
                  ? "Buscar categoria..."
                  : "Buscar por código, descrição ou categoria..."
              }
              className="pl-9"
            />
          </div>

          {visao === "itens" && (
            <Select value={filterCategoriaItem} onValueChange={setFilterCategoriaItem}>
              <SelectTrigger className="w-full sm:w-64">
                <SelectValue placeholder="Filtrar por categoria" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="todas">Todas as categorias</SelectItem>
                {categorySummaries.map((cat) => (
                  <SelectItem key={cat.nome} value={cat.nome}>
                    {cat.nome} ({cat.catalogoCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {visao === "categorias" && selectedCategories.size > 0 && (
          <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
            <span className="text-sm text-blue-900 font-medium flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-blue-600" />
              {selectedCategories.size} categoria(s) selecionada(s)
            </span>
            <Button
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 text-white"
              onClick={() => openModalForCategories(Array.from(selectedCategories))}
            >
              Alterar / Unificar Selecionadas
            </Button>
          </div>
        )}

        {visao === "itens" && selectedItemKeys.size > 0 && (
          <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-lg px-4 py-2.5">
            <span className="text-sm text-blue-900 font-medium flex items-center gap-2">
              <CheckSquare className="h-4 w-4 text-blue-600" />
              {selectedItemKeys.size} item(ns) selecionado(s)
            </span>
            <Button
              size="sm"
              className="bg-blue-600 hover:bg-blue-700 text-white"
              onClick={() => openModalForItems()}
            >
              Alterar Categoria dos Selecionados
            </Button>
          </div>
        )}

        {isLoading ? (
          <div className="py-10 text-center text-sm text-muted-foreground flex items-center justify-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Carregando categorias de {moduloLabel}...
          </div>
        ) : visao === "categorias" ? (
          <div className="border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-12 text-center">
                    <Checkbox
                      checked={
                        filteredCategorySummaries.length > 0 &&
                        filteredCategorySummaries.every((c) => selectedCategories.has(c.nome))
                      }
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedCategories(new Set(filteredCategorySummaries.map((c) => c.nome)));
                        } else {
                          setSelectedCategories(new Set());
                        }
                      }}
                    />
                  </TableHead>
                  <TableHead>{fieldLabel}</TableHead>
                  <TableHead className="text-center w-36">No Catálogo</TableHead>
                  <TableHead className="text-center w-44">Em Diretorias/Gerências</TableHead>
                  <TableHead className="text-center w-32">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredCategorySummaries.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                      Nenhuma categoria encontrada.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredCategorySummaries.map((cat) => (
                    <TableRow key={cat.nome} className="hover:bg-muted/30">
                      <TableCell className="text-center">
                        <Checkbox
                          checked={selectedCategories.has(cat.nome)}
                          onCheckedChange={(checked) => {
                            const next = new Set(selectedCategories);
                            if (checked) next.add(cat.nome);
                            else next.delete(cat.nome);
                            setSelectedCategories(next);
                          }}
                        />
                      </TableCell>
                      <TableCell className="font-medium">
                        <Badge variant="outline" className="font-normal text-xs">
                          {cat.nome}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center text-sm">{cat.catalogoCount}</TableCell>
                      <TableCell className="text-center text-sm">{cat.registrosCount}</TableCell>
                      <TableCell className="text-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 gap-1 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                          onClick={() => openModalForCategories([cat.nome])}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Alterar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="border rounded-lg overflow-hidden max-h-[520px] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50">
                  <TableHead className="w-12 text-center">
                    <Checkbox
                      checked={
                        filteredDisplayItems.length > 0 &&
                        filteredDisplayItems.slice(0, 100).every((i) => selectedItemKeys.has(i.key))
                      }
                      onCheckedChange={(checked) => {
                        if (checked) {
                          setSelectedItemKeys(new Set(filteredDisplayItems.slice(0, 100).map((i) => i.key)));
                        } else {
                          setSelectedItemKeys(new Set());
                        }
                      }}
                    />
                  </TableHead>
                  <TableHead className="w-24">Código</TableHead>
                  <TableHead>{modulo === "aquisicao" ? "Descrição" : "Objeto"}</TableHead>
                  {isServicosModulo && <TableHead className="w-32">Origem</TableHead>}
                  <TableHead className="w-64">{fieldLabel} Atual</TableHead>
                  <TableHead className="text-center w-28">Ação</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDisplayItems.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={isServicosModulo ? 6 : 5} className="text-center py-8 text-muted-foreground">
                      Nenhum item encontrado.
                    </TableCell>
                  </TableRow>
                ) : (
                  filteredDisplayItems.slice(0, 100).map((item) => (
                    <TableRow key={item.key} className="hover:bg-muted/30">
                      <TableCell className="text-center">
                        <Checkbox
                          checked={selectedItemKeys.has(item.key)}
                          onCheckedChange={(checked) => {
                            const next = new Set(selectedItemKeys);
                            if (checked) next.add(item.key);
                            else next.delete(item.key);
                            setSelectedItemKeys(next);
                          }}
                        />
                      </TableCell>
                      <TableCell className="font-mono text-sm">{item.code || "-"}</TableCell>
                      <TableCell className="text-sm max-w-md truncate" title={item.title}>
                        {item.title}
                      </TableCell>
                      {isServicosModulo && (
                        <TableCell>
                          <Badge variant="secondary" className="text-[11px] font-normal">
                            {item.origemLabel}
                          </Badge>
                        </TableCell>
                      )}
                      <TableCell>
                        <Badge variant="outline" className="font-normal text-xs">
                          {item.category}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 gap-1 text-blue-600 hover:text-blue-700 hover:bg-blue-50"
                          onClick={() => {
                            const single = new Set([item.key]);
                            setSelectedItemKeys(single);
                            openModalForItems(single);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Alterar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
      </Card>

      {/* Modal de alteração / padronização de categoria */}
      <Dialog open={modalOpen} onOpenChange={(open) => !isSaving && setModalOpen(open)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Alterar {fieldLabel} — {moduloLabel}</DialogTitle>
            <DialogDescription>
              {isServicosModulo
                ? "Escolha um tipo de contratação padrão ou digite o novo valor. A atualização será aplicada no catálogo e nos painéis de Diretoria e Gerência."
                : "Escolha uma categoria padrão existente ou digite o novo nome padronizado. A atualização será aplicada no catálogo e nos painéis de Diretoria e Gerência."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {modalMode === "categoria" ? (
              <div className="space-y-2">
                <label className="text-sm font-medium text-foreground">
                  Categoria(s) de Origem
                </label>
                {modalSourceCategories.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 p-2.5 rounded-md border bg-muted/30">
                    {modalSourceCategories.map((cat) => (
                      <Badge key={cat} variant="secondary" className="text-xs">
                        {cat}
                      </Badge>
                    ))}
                  </div>
                ) : (
                  <Select
                    value={modalSourceCategories[0] || ""}
                    onValueChange={(val) => setModalSourceCategories([val])}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Selecione a categoria a alterar" />
                    </SelectTrigger>
                    <SelectContent>
                      {categorySummaries.map((cat) => (
                        <SelectItem key={cat.nome} value={cat.nome}>
                          {cat.nome} ({cat.totalCount} registros)
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            ) : (
              <div className="p-3 rounded-md border bg-muted/30 text-sm text-foreground">
                <strong>{selectedItemKeys.size}</strong> registro(s) selecionado(s) terão a categoria atualizada.
              </div>
            )}

            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Selecionar categoria existente (opcional)
              </label>
              <Select
                value={availableCategories.includes(modalTargetCategoria) ? modalTargetCategoria : ""}
                onValueChange={(val) => setModalTargetCategoria(val)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione uma categoria padrão..." />
                </SelectTrigger>
                <SelectContent>
                  {availableCategories.map((cat) => (
                    <SelectItem key={cat} value={cat}>
                      {cat}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Nova categoria (ou confirme o nome padronizado) *
              </label>
              <Input
                value={modalTargetCategoria}
                onChange={(e) => setModalTargetCategoria(e.target.value)}
                placeholder={
                  atributo === "unidades"
                    ? isServicosModulo
                      ? "Ex: GESL"
                      : "Ex: UND"
                    : modulo === "aquisicao"
                    ? "Ex: FERRAMENTAS PERECÍVEIS"
                    : "Ex: Renovação"
                }
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOpen(false)} disabled={isSaving}>
              Cancelar
            </Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700 text-white"
              onClick={handleConfirmChange}
              disabled={isSaving || !modalTargetCategoria.trim() || (modalMode === "categoria" && modalSourceCategories.length === 0)}
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Aplicando...
                </>
              ) : (
                "Aplicar Alteração"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal de cadastro de nova categoria / unidade */}
      <Dialog open={createModalOpen} onOpenChange={(open) => !isCreating && setCreateModalOpen(open)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Cadastrar {fieldLabel} — {moduloLabel}</DialogTitle>
            <DialogDescription>
              Adicione um novo valor padrão para {moduloLabel}. Ele ficará disponível imediatamente na listagem e nos formulários do painel administrativo.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <label className="text-sm font-medium text-foreground">
                Nome da nova {fieldLabel.toLowerCase()} *
              </label>
              <Input
                value={newCategoriaNome}
                onChange={(e) => setNewCategoriaNome(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newCategoriaNome.trim() && !isCreating) {
                    e.preventDefault();
                    handleCreateCategoria();
                  }
                }}
                placeholder={
                  atributo === "unidades"
                    ? isServicosModulo
                      ? "Ex: GESL"
                      : "Ex: UND"
                    : modulo === "aquisicao"
                    ? "Ex: MATERIAIS DE SEGURANÇA"
                    : "Ex: Renovação"
                }
                autoFocus
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateModalOpen(false)} disabled={isCreating}>
              Cancelar
            </Button>
            <Button
              className="bg-blue-600 hover:bg-blue-700 text-white"
              onClick={handleCreateCategoria}
              disabled={isCreating || !newCategoriaNome.trim()}
            >
              {isCreating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Cadastrando...
                </>
              ) : (
                `Cadastrar ${fieldLabel}`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

