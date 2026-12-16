/**
 * =========================================================================
 * PLANO ANUAL 2027 - BACKEND GOOGLE APPS SCRIPT (CUSTO ZERO)
 * =========================================================================
 * Planilha Oficial:
 * https://docs.google.com/spreadsheets/d/1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc/edit?gid=604009512#gid=604009512
 *
 * Instruções de Implantação:
 * 1. Abra a sua Planilha Google oficial acima
 * 2. Clique em Extensões > Apps Script
 * 3. Substitua todo o conteúdo pelo código deste arquivo
 * 4. Clique em "Implantar" > "Gerenciar Implantações"
 *    - Clique no ícone de lápis (Editar)
 *    - Selecione Versão: "Nova versão"
 *    - Clique em "Implantar"
 * =========================================================================
 */

// ================= CONSTANTES E CONFIGURAÇÃO =================
const SPREADSHEET_ID = "1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc";
const SPREADSHEET_URL = "https://docs.google.com/spreadsheets/d/1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc/edit?gid=604009512#gid=604009512";
const OFFICIAL_GID = "604009512";

// Planilha de Origem para Migração
const ORIGIN_SPREADSHEET_ID = "10av2TSqdF6jOanJ-bBscc3I13vpm1W5RALvsgPAnK-o";
const ORIGIN_SPREADSHEET_URL = "https://docs.google.com/spreadsheets/d/10av2TSqdF6jOanJ-bBscc3I13vpm1W5RALvsgPAnK-o/edit?usp=sharing";

const SHEETS = {
  DIRETORIAS: "diretorias",
  GERENCIAS: "gerencias",
  PERIODOS: "periodos",
  CODIGOS_ACESSO: "codigos_acesso",
  SOLICITACOES: "solicitacoes",
  SERVICOS: "servicos",
  SERVICOS_CATALOGO: "servicos_catalogo",
  ITENS_CATALOGO: "itens_catalogo",
  LOGS: "logs_atividades",
  LOGS_ORCAMENTARIOS: "log_orcamentario",
  ADMIN_CONFIG: "admin_config",
  RESTRICOES: "restricoes_atividades",
  FUNCIONARIOS: "funcionarios"
};

// ==================== ROTEAMENTO HTTP GET ====================

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || "ping";

    if (action === "ping") {
      return jsonResponse({
        success: true,
        message: "Google Apps Script Backend PAC 2027 ativo!",
        spreadsheetId: SPREADSHEET_ID,
        spreadsheetUrl: SPREADSHEET_URL,
        officialGid: OFFICIAL_GID,
        timestamp: new Date().toISOString()
      });
    }

    if (action === "getSpreadsheetInfo") {
      const ss = getSs();
      const sheetsList = ss.getSheets().map(s => ({
        name: s.getName(),
        id: s.getSheetId(),
        gid: String(s.getSheetId()),
        rows: s.getLastRow(),
        cols: s.getLastColumn(),
        isOfficialTarget: String(s.getSheetId()) === OFFICIAL_GID
      }));
      return jsonResponse({
        success: true,
        data: {
          spreadsheetId: SPREADSHEET_ID,
          spreadsheetUrl: SPREADSHEET_URL,
          officialGid: OFFICIAL_GID,
          sheets: sheetsList
        }
      });
    }

    if (action === "getDataByGid") {
      const targetGid = params.gid || OFFICIAL_GID;
      const sheet = getSheetByGid(targetGid);
      if (!sheet) {
        return jsonResponse({ success: false, error: "Aba não encontrada para gid: " + targetGid }, 404);
      }
      const data = getSheetData(sheet.getName());
      return jsonResponse({
        success: true,
        gid: targetGid,
        sheetName: sheet.getName(),
        count: data.length,
        data
      });
    }

    if (action === "initSpreadsheet") {
      const result = initSpreadsheet();
      return jsonResponse({ success: true, result });
    }

    if (action === "migrateAllDataFromOldSpreadsheet" || action === "migrateFromOldSpreadsheet") {
      const result = migrateAllDataFromOldSpreadsheet();
      return jsonResponse({ success: true, result });
    }

    if (action === "deduplicateSpreadsheet" || action === "cleanDuplicates") {
      const result = deduplicateAllSheets();
      return jsonResponse({ success: true, result });
    }

    if (action === "getDiretorias") {
      const rawData = getSheetData(SHEETS.DIRETORIAS);
      const seen = {};
      const data = [];
      rawData.forEach(d => {
        const sigla = String(d.sigla || "").trim().toUpperCase();
        const key = sigla || String(d.id || "").trim().toLowerCase();
        if (key && !seen[key]) {
          seen[key] = true;
          data.push(d);
        }
      });
      return jsonResponse({ success: true, data });
    }

    if (action === "getGerencias") {
      const rawData = getSheetData(SHEETS.GERENCIAS);
      const seenGer = {};
      let data = [];
      rawData.forEach(g => {
        const dId = String(g.diretoria_id || "").trim().toLowerCase();
        const s = String(g.sigla || "").trim().toUpperCase();
        const key = (dId && s) ? `${dId}-${s}` : String(g.id || s).trim().toLowerCase();
        if (key && !seenGer[key]) {
          seenGer[key] = true;
          data.push(g);
        }
      });
      if (params.diretoria_id) {
        const targetDir = String(params.diretoria_id).trim().toLowerCase();
        // Permite buscar por UUID ou por sigla da diretoria
        const diretoriasData = getSheetData(SHEETS.DIRETORIAS);
        const matchedDir = diretoriasData.find(d => 
          String(d.id || "").trim().toLowerCase() === targetDir || 
          String(d.sigla || "").trim().toLowerCase() === targetDir
        );
        const targetId = matchedDir ? String(matchedDir.id).trim().toLowerCase() : targetDir;
        data = data.filter(g => String(g.diretoria_id || "").trim().toLowerCase() === targetId);
      }
      return jsonResponse({ success: true, data });
    }

    if (action === "getPeriodos") {
      const rawData = getSheetData(SHEETS.PERIODOS);
      const seenPer = {};
      const data = [];
      rawData.forEach(p => {
        const key = String(p.id || p.nome || "").trim().toLowerCase();
        if (key && !seenPer[key]) {
          seenPer[key] = true;
          data.push(p);
        }
      });
      return jsonResponse({ success: true, data });
    }

    // Leitura otimizada de solicitações com hidratação do catálogo
    if (action === "getSolicitacoes") {
      if (params.diretoria_id && String(params.diretoria_id).trim().length <= 4) {
        const diretoriasData = getSheetData(SHEETS.DIRETORIAS);
        const dMatch = diretoriasData.find(d => String(d.sigla || "").trim().toLowerCase() === String(params.diretoria_id).trim().toLowerCase());
        if (dMatch && dMatch.id) {
          params.diretoria_id = dMatch.id;
        }
      }
      const rawSolicitacoes = getSolicitacoesFast(params);
      const data = hydrateSolicitacoesWithCatalog(rawSolicitacoes);
      return jsonResponse({ success: true, data });
    }

    if (action === "getSolicitacoesCountByDiretoria") {
      const counts = getSolicitacoesCountByDiretoria();
      return jsonResponse({ success: true, data: counts });
    }

    if (action === "getFuncionarios") {
      const data = getSheetData(SHEETS.FUNCIONARIOS);
      return jsonResponse({ success: true, data });
    }

    if (action === "getServicos") {
      let data = getSheetData(SHEETS.SERVICOS);
      // Hidrata a sigla da gerência e da diretoria
      const gerenciasData = getSheetData(SHEETS.GERENCIAS);
      const diretoriasData = getSheetData(SHEETS.DIRETORIAS);
      const servicosCatalogoRaw = getSheetData(SHEETS.SERVICOS_CATALOGO);

      const servCatMap = new Map();
      servicosCatalogoRaw.forEach(c => {
        if (c.id) servCatMap.set(String(c.id).toLowerCase(), c);
        if (c.item !== undefined && c.item !== null && c.item !== "") {
          const itemTrimmed = String(c.item).trim();
          servCatMap.set(itemTrimmed, c);
          const parsed = parseInt(c.item, 10);
          if (!isNaN(parsed)) servCatMap.set(String(parsed), c);
        }
      });

      const gerMap = {};
      const gerToDirMap = {};
      gerenciasData.forEach(g => {
        if (g.id && g.sigla) gerMap[String(g.id).toLowerCase()] = String(g.sigla);
        if (g.id && g.diretoria_id) gerToDirMap[String(g.id).toLowerCase()] = String(g.diretoria_id).toLowerCase();
        if (g.sigla && g.diretoria_id) gerToDirMap[String(g.sigla).toLowerCase()] = String(g.diretoria_id).toLowerCase();
      });
      const dirMap = {};
      diretoriasData.forEach(d => {
        if (d.id && d.sigla) dirMap[String(d.id).toLowerCase()] = String(d.sigla);
        if (d.sigla) dirMap[String(d.sigla).toLowerCase()] = String(d.sigla);
      });
      data.forEach(s => {
        if (s.status) s.status = String(s.status).trim().toLowerCase();
        const itemKey = s.item !== undefined && s.item !== null ? String(s.item).trim() : "";
        const parsedItemKey = parseInt(s.item, 10);
        const cat = (s.servico_catalogo_id && servCatMap.get(String(s.servico_catalogo_id).toLowerCase()))
          || (itemKey ? servCatMap.get(itemKey) : null)
          || (!isNaN(parsedItemKey) ? servCatMap.get(String(parsedItemKey)) : null);
        if (cat) {
          if (!s.objeto && cat.objeto) s.objeto = cat.objeto;
          if (!s.tipo_contratacao && cat.tipo_contratacao) s.tipo_contratacao = cat.tipo_contratacao;
          const sEst = s.estimativa_valor !== undefined && s.estimativa_valor !== "" ? parseSafeNumberGAS(s.estimativa_valor) : 0;
          if (sEst === 0 && cat.estimativa_valor !== undefined && Number(cat.estimativa_valor) > 0) {
            s.estimativa_valor = parseSafeNumberGAS(cat.estimativa_valor);
          }
          if ((s.contrato === undefined || s.contrato === "") && cat.contrato !== undefined) s.contrato = cat.contrato;
          if ((s.contratada === undefined || s.contratada === "") && cat.contratada !== undefined) s.contratada = cat.contratada;
          if (!s.grau_prioridade && cat.grau_prioridade) s.grau_prioridade = cat.grau_prioridade;
          if (!s.vinculacao && cat.vinculacao) s.vinculacao = cat.vinculacao;
          if ((s.dependencia_descricao === undefined || s.dependencia_descricao === "") && cat.dependencia_descricao !== undefined) {
            s.dependencia_descricao = cat.dependencia_descricao;
          }
        }
        if (s.gerencia_id && gerMap[String(s.gerencia_id).toLowerCase()]) {
          s.gerencia = gerMap[String(s.gerencia_id).toLowerCase()];
        }
        const resolvedDirId = (s.diretoria_id && String(s.diretoria_id).trim().toLowerCase()) ||
          (s.gerencia_id && gerToDirMap[String(s.gerencia_id).trim().toLowerCase()]) ||
          (s.unidade_demandante && gerToDirMap[String(s.unidade_demandante).trim().toLowerCase()]) ||
          "";
        if (!s.diretoria_id && resolvedDirId) {
          s.diretoria_id = resolvedDirId;
        }
        const dirSigla = (resolvedDirId && dirMap[resolvedDirId]) || "";
        if (dirSigla) {
          s.diretoria_sigla = dirSigla;
          s.diretorias = { sigla: dirSigla };
        }
      });
      if (params.gerencia_id) {
        const targetGer = String(params.gerencia_id).trim().toLowerCase();
        data = data.filter(s => String(s.gerencia_id || "").trim().toLowerCase() === targetGer);
      }
      if (params.diretoria_id) {
        const rawDir = String(params.diretoria_id).trim().toLowerCase();
        const matchedD = diretoriasData.find(d => 
          String(d.id || "").toLowerCase() === rawDir || 
          String(d.sigla || "").toLowerCase() === rawDir
        );
        const targetDir = matchedD ? String(matchedD.id).toLowerCase() : rawDir;
        const targetSigla = matchedD ? String(matchedD.sigla).toLowerCase() : rawDir;
        const gerIdsDaDir = new Set(
          gerenciasData
            .filter(g => String(g.diretoria_id || "").trim().toLowerCase() === targetDir)
            .map(g => String(g.id || "").trim().toLowerCase())
            .filter(Boolean)
        );
        const gerSiglasDaDir = new Set(
          gerenciasData
            .filter(g => String(g.diretoria_id || "").trim().toLowerCase() === targetDir)
            .map(g => String(g.sigla || "").trim().toLowerCase())
            .filter(Boolean)
        );
        data = data.filter(s => {
          const sDir = String(s.diretoria_id || "").trim().toLowerCase();
          if (sDir) {
            return sDir === targetDir || sDir === targetSigla;
          }
          const sGer = String(s.gerencia_id || "").trim().toLowerCase();
          const sUnid = String(s.unidade_demandante || "").trim().toLowerCase();
          return gerIdsDaDir.has(sGer) || gerSiglasDaDir.has(sUnid);
        });
      }
      if (params.periodo_id) {
        const targetPer = String(params.periodo_id).trim().toLowerCase();
        data = data.filter(s => String(s.periodo_id || "").trim().toLowerCase() === targetPer);
      }
      if (params.status) {
        const statuses = params.status.split(",").map(s => s.trim().toLowerCase());
        data = data.filter(s => statuses.includes(String(s.status || "").trim().toLowerCase()));
      }
      return jsonResponse({ success: true, data });
    }

    if (action === "getServicosCatalogo") {
      const rawData = getSheetData(SHEETS.SERVICOS_CATALOGO);
      const seenSc = {};
      let data = [];
      rawData.forEach(s => {
        const itemNum = parseInt(s.item, 10);
        const key = (!isNaN(itemNum) && itemNum > 0) ? String(itemNum) : String(s.id || "").toLowerCase();
        if (key && !seenSc[key]) {
          seenSc[key] = true;
          data.push(s);
        }
      });
      if (params.gerencia_id) {
        const targetGer = String(params.gerencia_id).trim().toLowerCase();
        data = data.filter(s => !s.gerencia_id || String(s.gerencia_id).trim().toLowerCase() === targetGer);
      }
      return jsonResponse({ success: true, data });
    }

    if (action === "getItensCatalogo") {
      const rawData = getSheetData(SHEETS.ITENS_CATALOGO);
      const seenIc = {};
      const data = [];
      rawData.forEach(i => {
        const code = parseInt(i.codigo, 10);
        const key = (!isNaN(code) && code > 0) ? String(code) : String(i.id || "").toLowerCase();
        if (key && !seenIc[key]) {
          seenIc[key] = true;
          data.push(i);
        }
      });
      return jsonResponse({ success: true, data });
    }

    if (action === "getAdminConfig") {
      const rows = getSheetData(SHEETS.ADMIN_CONFIG);
      const config = {};
      rows.forEach(r => {
        if (!r.chave) return;
        try {
          config[r.chave] = typeof r.valor === "string" ? JSON.parse(r.valor) : r.valor;
        } catch {
          config[r.chave] = r.valor;
        }
      });
      return jsonResponse({ success: true, data: config });
    }

    if (action === "getLogsAtividades") {
      let data = getSheetData(SHEETS.LOGS);
      if (params.lixeira === "true") {
        data = data.filter(l => l.deleted_at && l.deleted_at !== "");
      } else {
        data = data.filter(l => !l.deleted_at || l.deleted_at === "");
      }
      return jsonResponse({ success: true, data: data.slice(-300).reverse() });
    }

    if (action === "getLogsOrcamentarios") {
      const data = getSheetData(SHEETS.LOGS_ORCAMENTARIOS);
      return jsonResponse({ success: true, data: data.slice(-300).reverse() });
    }

    if (action === "getRestricoesAtividades") {
      const data = getSheetData(SHEETS.RESTRICOES);
      return jsonResponse({ success: true, data });
    }

    if (action === "getCodigosAcesso") {
      const rawData = getSheetData(SHEETS.CODIGOS_ACESSO);
      const seenCa = {};
      const data = [];
      rawData.forEach(c => {
        const key = `${c.scope || ""}-${c.diretoria_id || ""}-${c.gerencia_id || ""}-${c.codigo_hash || c.codigo || ""}`.toLowerCase();
        if (key && !seenCa[key]) {
          seenCa[key] = true;
          data.push(c);
        }
      });
      return jsonResponse({ success: true, data });
    }

    if (action === "getTable" || action === "getTableData") {
      const tableName = params.table || params.sheet || SHEETS.SOLICITACOES;
      const data = getSheetData(tableName);
      return jsonResponse({
        success: true,
        table: tableName,
        count: data.length,
        data
      });
    }

    return jsonResponse({ success: false, error: "Ação desconhecida no GET: " + action }, 400);
  } catch (error) {
    return jsonResponse({ success: false, error: error.message || String(error) }, 500);
  }
}

// ==================== ROTEAMENTO HTTP POST ====================

function doPost(e) {
  const lock = LockService.getScriptLock();
  let lockAcquired = false;
  try {
    try {
      lockAcquired = lock.tryLock(25000);
    } catch (lockErr) {
      lockAcquired = false;
    }

    if (!lockAcquired) {
      return jsonResponse({
        success: false,
        isLockTimeout: true,
        error: "Servidor ocupado com operação concorrente. Por favor, tente novamente em instantes."
      }, 503);
    }

    let body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }
    const action = body.action || "";

    if (action === "initSpreadsheet") {
      const result = initSpreadsheet();
      return jsonResponse({ success: true, result });
    }

    if (action === "migrateAllDataFromOldSpreadsheet" || action === "migrateFromOldSpreadsheet") {
      const result = migrateAllDataFromOldSpreadsheet();
      return jsonResponse({ success: true, result });
    }

    if (action === "deduplicateSpreadsheet" || action === "cleanDuplicates") {
      const result = deduplicateAllSheets();
      return jsonResponse({ success: true, result });
    }

    if (action === "validateAccessCode") {
      const result = handleValidateAccessCode(body.code, body.scope, body.diretoria_id, body.gerencia_id);
      return jsonResponse(result);
    }

    // ============ INSERÇÃO EM LOTE GENÉRICA ============
    if (action === "bulkInsert") {
      const sheetName = SHEETS[String(body.sheet).toUpperCase()] || body.sheet;
      let items = body.items || [];
      if (!sheetName || items.length === 0) {
        return jsonResponse({ success: true, count: 0 });
      }
      let nextItem = (sheetName === SHEETS.SERVICOS || sheetName === SHEETS.SERVICOS_CATALOGO) ? getNextServicoItemIndex(sheetName) : 1;
      items = items.map(it => {
        const copy = { ...it };
        if (copy.id) {
          if (typeof copy.id === "string" && (copy.id.startsWith("item-") || copy.id.startsWith("per-") || copy.id.startsWith("sol-") || copy.id.startsWith("res-"))) {
            // Preserva identificadores com prefixos estáveis
          } else {
            copy.id = ensureCanonicalUuid(copy.id);
          }
        } else if (copy.codigo && sheetName === SHEETS.ITENS_CATALOGO) {
          copy.id = "item-" + copy.codigo;
        } else {
          copy.id = generateCanonicalUuid();
        }

        if ((sheetName === SHEETS.SERVICOS || sheetName === SHEETS.SERVICOS_CATALOGO) && (!copy.item || Number(copy.item) <= 0)) {
          copy.item = nextItem++;
        }
        return copy;
      });
      const count = appendRowsBulk(sheetName, items);
      return jsonResponse({ success: true, count });
    }

    // ============ SOLICITAÇÕES ============
    if (action === "createSolicitacao") {
      const item = hydrateSolicitacaoPayloadWithCatalog(body.solicitacao || {});
      const codeCheck = item.codigo ? parseInt(item.codigo, 10) || 0 : 0;
      if (!(codeCheck > 0) && isPlaceholderMaterialDescGAS(item.descricao)) {
        return jsonResponse({ success: false, error: "Material sem código e descrição identificados" });
      }
      item.id = ensureCanonicalUuid(item.id);
      if (!item.created_at) item.created_at = new Date().toISOString();
      item.updated_at = new Date().toISOString();
      const saved = appendRow(SHEETS.SOLICITACOES, item);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "updateSolicitacao") {
      const id = body.id;
      const updates = hydrateSolicitacaoPayloadWithCatalog(body.updates || {});
      updates.updated_at = new Date().toISOString();
      const updated = updateRow(SHEETS.SOLICITACOES, id, updates);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "deleteSolicitacao") {
      const success = deleteRow(SHEETS.SOLICITACOES, body.id);
      return jsonResponse({ success });
    }

    if (action === "deleteSolicitacoesBulk") {
      const count = deleteRowsBulk(SHEETS.SOLICITACOES, body.ids || []);
      return jsonResponse({ success: true, deletedCount: count });
    }

    if (action === "updateSolicitacaoStatus") {
      const updates = {
        status: body.status,
        updated_at: new Date().toISOString()
      };
      if (body.justificativa_rejeicao !== undefined) {
        updates.justificativa_rejeicao = body.justificativa_rejeicao;
      }
      const updated = updateRow(SHEETS.SOLICITACOES, body.id, updates);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "updateSolicitacaoStatusBulk") {
      const ids = body.ids || [];
      const status = body.status;
      const now = new Date().toISOString();
      const updates = ids.map(id => ({
        id,
        status,
        updated_at: now,
        justificativa_rejeicao: body.justificativa_rejeicao || ""
      }));
      const count = updateRowsBulk(SHEETS.SOLICITACOES, updates);
      return jsonResponse({ success: true, updatedCount: count });
    }

    if (action === "updateSolicitacoesBulkData") {
      const hydratedItems = (body.items || []).map(it => hydrateSolicitacaoPayloadWithCatalog(it));
      const count = updateRowsBulk(SHEETS.SOLICITACOES, hydratedItems);
      return jsonResponse({ success: true, updatedCount: count });
    }

    if (action === "repararIdentificacaoSolicitacoes") {
      const repairedCount = repararIdentificacaoSolicitacoesSheet();
      return jsonResponse({ success: true, repairedCount });
    }

    if (action === "limparSolicitacoesNaoIdentificadas") {
      const deletedCount = limparSolicitacoesNaoIdentificadasSheet();
      return jsonResponse({ success: true, deletedCount });
    }

    if (action === "removerServicosDuplicados") {
      const deletedCount = removerServicosDuplicadosSheet();
      return jsonResponse({ success: true, deletedCount });
    }

    if (action === "removerDuplicadosTodaPlanilha") {
      const result = removerDuplicadosTodaPlanilha();
      return jsonResponse({ success: true, ...result });
    }

    if (action === "organizarFormatosTodaPlanilha") {
      const result = organizarFormatosTodaPlanilha();
      return jsonResponse({ success: true, ...result });
    }

    if (action === "repararServicosAprovados") {
      const result = repararServicosAprovadosSheet();
      return jsonResponse({ success: true, ...result });
    }

    if (action === "transferirSolicitacoesParaGerenciaBulk") {
      const ids = body.ids || [];
      const gerencia_id = body.gerencia_id;
      const diretoria_id = body.diretoria_id;
      const now = new Date().toISOString();
      const updates = ids.map(id => ({
        id,
        gerencia_id,
        diretoria_id,
        updated_at: now
      }));
      const count = updateRowsBulk(SHEETS.SOLICITACOES, updates);
      return jsonResponse({ success: true, count });
    }

    // ============ SERVIÇOS ============
    if (action === "createServico") {
      const item = body.servico || {};
      item.id = ensureCanonicalUuid(item.id);
      if (!item.item || Number(item.item) <= 0) {
        item.item = getNextServicoItemIndex(SHEETS.SERVICOS, item.gerencia_id);
      } else {
        item.item = parseInt(item.item, 10) || 1;
      }
      if (!item.created_at) item.created_at = new Date().toISOString();
      item.updated_at = new Date().toISOString();
      const saved = appendRow(SHEETS.SERVICOS, item);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "updateServico") {
      const id = body.id;
      const updates = body.updates || {};
      updates.updated_at = new Date().toISOString();
      const updated = updateRow(SHEETS.SERVICOS, id, updates);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "deleteServico") {
      const success = deleteRow(SHEETS.SERVICOS, body.id);
      return jsonResponse({ success });
    }

    if (action === "deleteServicosBulk") {
      const count = deleteRowsBulk(SHEETS.SERVICOS, body.ids || []);
      return jsonResponse({ success: true, deletedCount: count });
    }

    if (action === "updateServicoStatusBulk") {
      const ids = body.ids || [];
      const status = body.status;
      const now = new Date().toISOString();
      const updates = ids.map(id => ({
        id,
        status,
        updated_at: now,
        justificativa_rejeicao: body.justificativa_rejeicao || ""
      }));
      const count = updateRowsBulk(SHEETS.SERVICOS, updates);
      return jsonResponse({ success: true, updatedCount: count });
    }

    if (action === "updateServicosBulkData") {
      const count = updateRowsBulk(SHEETS.SERVICOS, body.items || []);
      return jsonResponse({ success: true, updatedCount: count });
    }

    if (action === "transferirServicosParaGerenciaBulk") {
      const ids = body.ids || [];
      const gerencia_id = body.gerencia_id;
      const diretoria_id = body.diretoria_id;
      const unidade_demandante = body.unidade_demandante;
      const now = new Date().toISOString();
      const updates = ids.map(id => ({
        id,
        gerencia_id,
        diretoria_id,
        unidade_demandante: unidade_demandante || "",
        updated_at: now
      }));
      const count = updateRowsBulk(SHEETS.SERVICOS, updates);
      return jsonResponse({ success: true, count });
    }

    // ============ CATÁLOGO DE MATERIAIS (ITENS_CATALOGO) ============
    if (action === "createItemCatalogo") {
      const item = body.item || {};
      if (item.codigo) item.codigo = parseInt(item.codigo, 10) || 0;
      if (item.valor_unitario !== undefined) item.valor_unitario = parseSafeNumberGAS(item.valor_unitario, 0);
      if (item.valorUnitario !== undefined) item.valor_unitario = parseSafeNumberGAS(item.valorUnitario, 0);
      if (!item.id) item.id = item.codigo ? ("item-" + item.codigo) : generateCanonicalUuid();
      if (!item.created_at) item.created_at = new Date().toISOString();
      const saved = appendRow(SHEETS.ITENS_CATALOGO, item);
      distributeNewCatalogItemToSolicitacoes(saved || item);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "updateItemCatalogo") {
      const updates = body.updates || {};
      if (updates.codigo !== undefined) updates.codigo = parseInt(updates.codigo, 10) || 0;
      if (updates.valor_unitario !== undefined) updates.valor_unitario = parseSafeNumberGAS(updates.valor_unitario, 0);
      if (updates.valorUnitario !== undefined) updates.valor_unitario = parseSafeNumberGAS(updates.valorUnitario, 0);
      const updated = updateRow(SHEETS.ITENS_CATALOGO, body.id, updates);
      const finalCodigo = updates.codigo || (updated && updated.codigo) || body.codigo || lookupCodigoFromCatalog(body.id);
      propagateItemCatalogoToSolicitacoes(body.id, updates, finalCodigo);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "deleteItemCatalogo") {
      const resolvedCodigo = body.codigo || lookupCodigoFromCatalog(body.id);
      deleteItemFromSolicitacoes(body.id, resolvedCodigo);
      const success = deleteRow(SHEETS.ITENS_CATALOGO, body.id);
      return jsonResponse({ success });
    }

    if (action === "deleteItensCatalogoBulk") {
      let ids = body.ids || [];
      const codigos = body.codigos || [];
      if (ids.length === 0 && codigos.length > 0) {
        ids = codigos.map(String);
      }
      const codMap = {};
      const catSheet = getSs().getSheetByName(SHEETS.ITENS_CATALOGO);
      if (catSheet && catSheet.getLastRow() > 1) {
        const catVals = catSheet.getDataRange().getValues();
        const headers = catVals[0].map(h => String(h).trim().toLowerCase());
        const idIdx = headers.indexOf("id");
        const codIdx = headers.indexOf("codigo");
        if (idIdx !== -1 && codIdx !== -1) {
          for (let i = 1; i < catVals.length; i++) {
            const rowId = String(catVals[i][idIdx] || "").trim().toLowerCase();
            const rowCod = catVals[i][codIdx];
            if (rowId) codMap[rowId] = rowCod;
            if (rowCod !== undefined && rowCod !== null && rowCod !== "") {
              codMap[String(rowCod).trim().toLowerCase()] = rowCod;
            }
          }
        }
      }
      ids.forEach((id, idx) => {
        const cod = codigos[idx] !== undefined ? codigos[idx] : codMap[String(id).trim().toLowerCase()];
        deleteItemFromSolicitacoes(id, cod);
      });
      const count = deleteRowsBulk(SHEETS.ITENS_CATALOGO, ids);
      return jsonResponse({ success: true, deletedCount: count });
    }

    if (action === "updateItensCatalogoBulk") {
      const updates = body.items || [];
      const count = updateRowsBulk(SHEETS.ITENS_CATALOGO, updates);
      updates.forEach(u => {
        if (u) propagateItemCatalogoToSolicitacoes(u.id, u, u.codigo || (u.id ? lookupCodigoFromCatalog(u.id) : undefined));
      });
      return jsonResponse({ success: true, updatedCount: count });
    }

    // ============ CATÁLOGO DE SERVIÇOS (SERVICOS_CATALOGO) ============
    if (action === "createServicoCatalogo") {
      const item = body.servico || {};
      if (!item.id) item.id = generateCanonicalUuid();
      if (!item.item || Number(item.item) <= 0) {
        item.item = getNextServicoItemIndex(SHEETS.SERVICOS_CATALOGO);
      } else {
        item.item = parseInt(item.item, 10) || 1;
      }
      if (item.estimativa_valor !== undefined) item.estimativa_valor = parseSafeNumberGAS(item.estimativa_valor, 0);
      if (!item.created_at) item.created_at = new Date().toISOString();
      const saved = appendRow(SHEETS.SERVICOS_CATALOGO, item);
      distributeNewCatalogServicoToServicos(saved || item);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "updateServicoCatalogo") {
      const updates = body.updates || {};
      if (updates.item !== undefined) updates.item = parseInt(updates.item, 10) || 1;
      if (updates.estimativa_valor !== undefined) updates.estimativa_valor = parseSafeNumberGAS(updates.estimativa_valor, 0);
      const updated = updateRow(SHEETS.SERVICOS_CATALOGO, body.id, updates);
      const finalItem = updates.item || (updated && updated.item) || body.item || lookupItemFromServicosCatalog(body.id);
      propagateServicoCatalogoToServicos(body.id, updates, finalItem);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "deleteServicoCatalogo") {
      const resolvedItem = body.item || lookupItemFromServicosCatalog(body.id);
      deleteServicoFromServicos(body.id, resolvedItem);
      const success = deleteRow(SHEETS.SERVICOS_CATALOGO, body.id);
      return jsonResponse({ success });
    }

    if (action === "deleteServicosCatalogoBulk") {
      let ids = body.ids || [];
      const items = body.items || [];
      if (ids.length === 0 && items.length > 0) {
        ids = items.map(String);
      }
      const itemMap = {};
      const catSheet = getSs().getSheetByName(SHEETS.SERVICOS_CATALOGO);
      if (catSheet && catSheet.getLastRow() > 1) {
        const catVals = catSheet.getDataRange().getValues();
        const headers = catVals[0].map(h => String(h).trim().toLowerCase());
        const idIdx = headers.indexOf("id");
        const itemIdx = headers.indexOf("item");
        if (idIdx !== -1 && itemIdx !== -1) {
          for (let i = 1; i < catVals.length; i++) {
            const rowId = String(catVals[i][idIdx] || "").trim().toLowerCase();
            const rowItem = catVals[i][itemIdx];
            if (rowId) itemMap[rowId] = rowItem;
            if (rowItem !== undefined && rowItem !== null && rowItem !== "") {
              itemMap[String(rowItem).trim().toLowerCase()] = rowItem;
            }
          }
        }
      }
      ids.forEach((id, idx) => {
        const it = items[idx] !== undefined ? items[idx] : itemMap[String(id).trim().toLowerCase()];
        deleteServicoFromServicos(id, it);
      });
      const count = deleteRowsBulk(SHEETS.SERVICOS_CATALOGO, ids);
      return jsonResponse({ success: true, deletedCount: count });
    }

    if (action === "updateServicosCatalogoBulk") {
      const updates = body.items || [];
      const count = updateRowsBulk(SHEETS.SERVICOS_CATALOGO, updates);
      updates.forEach(u => {
        if (u) propagateServicoCatalogoToServicos(u.id, u, u.item || (u.id ? lookupItemFromServicosCatalog(u.id) : undefined));
      });
      return jsonResponse({ success: true, updatedCount: count });
    }

    // ============ PERÍODOS ============
    if (action === "createPeriodo") {
      const periodo = body.periodo || {};
      if (!periodo.id) periodo.id = "per-" + (periodo.nome ? periodo.nome.replace(/\s+/g, "-").toLowerCase() : Utilities.getUuid());
      if (!periodo.created_at) periodo.created_at = new Date().toISOString();
      const saved = appendRow(SHEETS.PERIODOS, periodo);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "updatePeriodo") {
      const updated = updateRow(SHEETS.PERIODOS, body.id, body.updates || {});
      return jsonResponse({ success: true, data: updated });
    }

    // ============ ADMIN CONFIG (MINI ERP) ============
    if (action === "saveAdminConfig") {
      const chave = String(body.chave || "").trim();
      if (!chave) {
        return jsonResponse({ success: false, error: "Chave não informada" }, 400);
      }
      const valor = typeof body.valor === "object" ? JSON.stringify(body.valor) : String(body.valor !== undefined ? body.valor : "");
      const sheet = getOrCreateSheet(SHEETS.ADMIN_CONFIG);
      const now = new Date().toISOString();
      const lastRow = sheet.getLastRow();

      if (lastRow <= 1) {
        if (lastRow === 0) {
          sheet.getRange(1, 1, 1, 4).setValues([["id", "chave", "valor", "updated_at"]]);
        }
        appendRow(SHEETS.ADMIN_CONFIG, {
          id: generateCanonicalUuid(),
          chave,
          valor,
          updated_at: now
        });
        return jsonResponse({ success: true });
      }

      const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim().toLowerCase());
      const chaveIdx = headers.indexOf("chave");
      const valorIdx = headers.indexOf("valor");
      const updIdx = headers.indexOf("updated_at");
      const idIdx = headers.indexOf("id");

      let matchedRow = -1;
      if (chaveIdx !== -1) {
        const chaveVals = sheet.getRange(2, chaveIdx + 1, lastRow - 1, 1).getValues();
        for (let i = 0; i < chaveVals.length; i++) {
          if (String(chaveVals[i][0] || "").trim() === chave) {
            matchedRow = i + 2;
            break;
          }
        }
      }

      if (matchedRow !== -1) {
        if (valorIdx !== -1) sheet.getRange(matchedRow, valorIdx + 1).setValue(valor);
        if (updIdx !== -1) sheet.getRange(matchedRow, updIdx + 1).setValue(now);
        if (idIdx !== -1) {
          const curId = sheet.getRange(matchedRow, idIdx + 1).getValue();
          if (!curId) sheet.getRange(matchedRow, idIdx + 1).setValue(generateCanonicalUuid());
        }
      } else {
        appendRow(SHEETS.ADMIN_CONFIG, {
          id: generateCanonicalUuid(),
          chave,
          valor,
          updated_at: now
        });
      }
      return jsonResponse({ success: true });
    }

    // ============ LOGS DE ATIVIDADES ============
    if (action === "registrarLog") {
      const log = {
        id: Utilities.getUuid(),
        matricula: body.matricula || "sistema",
        acao: body.acao || "",
        tabela_afetada: body.tabelaAfetada || body.tabela_afetada || "",
        registro_id: String(body.registroId || body.registro_id || ""),
        detalhes: typeof body.detalhes === "object" ? JSON.stringify(body.detalhes) : String(body.detalhes || ""),
        deleted_at: "",
        created_at: new Date().toISOString()
      };
      appendRow(SHEETS.LOGS, log);
      return jsonResponse({ success: true, data: log });
    }

    if (action === "deleteLogAtividade") {
      const updated = updateRow(SHEETS.LOGS, body.id, { deleted_at: new Date().toISOString() });
      return jsonResponse({ success: !!updated });
    }

    if (action === "deleteLogsAtividadeBulk") {
      const ids = body.ids || [];
      const now = new Date().toISOString();
      const updates = ids.map(id => ({ id, deleted_at: now }));
      const count = updateRowsBulk(SHEETS.LOGS, updates);
      return jsonResponse({ success: true, count });
    }

    if (action === "restoreLogAtividade") {
      const updated = updateRow(SHEETS.LOGS, body.id, { deleted_at: "" });
      return jsonResponse({ success: !!updated });
    }

    if (action === "restoreLogsAtividadeBulk") {
      const ids = body.ids || [];
      const updates = ids.map(id => ({ id, deleted_at: "" }));
      const count = updateRowsBulk(SHEETS.LOGS, updates);
      return jsonResponse({ success: true, count });
    }

    if (action === "hardDeleteLogsAtividadeBulk") {
      const count = deleteRowsBulk(SHEETS.LOGS, body.ids || []);
      return jsonResponse({ success: true, deletedCount: count });
    }

    // ============ TRILHA FINANCEIRA (LOG ORÇAMENTÁRIO) ============
    if (action === "registrarLogOrcamentario") {
      const log = body.log || {};
      if (!log.id) log.id = Utilities.getUuid();
      if (!log.created_at) log.created_at = new Date().toISOString();
      appendRow(SHEETS.LOGS_ORCAMENTARIOS, log);
      return jsonResponse({ success: true, data: log });
    }

    if (action === "registrarLogsOrcamentariosBulk") {
      const logs = body.logs || [];
      const now = new Date().toISOString();
      const prepared = logs.map(l => ({
        ...l,
        id: l.id || Utilities.getUuid(),
        created_at: l.created_at || now
      }));
      appendRowsBulk(SHEETS.LOGS_ORCAMENTARIOS, prepared);
      return jsonResponse({ success: true, count: prepared.length });
    }

    if (action === "deleteLogOrcamentarioBulk") {
      const count = deleteRowsBulk(SHEETS.LOGS_ORCAMENTARIOS, body.ids || []);
      return jsonResponse({ success: true, deletedCount: count });
    }

    if (action === "updateLogOrcamentario") {
      const updated = updateRow(SHEETS.LOGS_ORCAMENTARIOS, body.id, body.updates || {});
      return jsonResponse({ success: true, data: updated });
    }

    // ============ RESTRIÇÕES DE ATIVIDADES ============
    if (action === "createRestricaoAtividade") {
      const item = body.restricao || {};
      if (!item.id) item.id = Utilities.getUuid();
      if (item.ativo === undefined) item.ativo = true;
      if (!item.created_at) item.created_at = new Date().toISOString();
      item.updated_at = new Date().toISOString();
      const saved = appendRow(SHEETS.RESTRICOES, item);
      return jsonResponse({ success: true, data: saved });
    }

    if (action === "createRestricoesAtividadesBulk") {
      const restricoes = body.restricoes || [];
      const now = new Date().toISOString();
      const prepared = restricoes.map(r => ({
        ...r,
        id: r.id || Utilities.getUuid(),
        ativo: r.ativo !== undefined ? r.ativo : true,
        created_at: r.created_at || now,
        updated_at: now
      }));
      appendRowsBulk(SHEETS.RESTRICOES, prepared);
      return jsonResponse({ success: true, count: prepared.length });
    }

    if (action === "updateRestricaoAtividade") {
      const updates = body.updates || {};
      updates.updated_at = new Date().toISOString();
      const updated = updateRow(SHEETS.RESTRICOES, body.id, updates);
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "toggleRestricaoAtividade") {
      const status = body.status;
      const isAtivo = status === "ativo" || status === true || String(status).toLowerCase() === "true";
      const updated = updateRow(SHEETS.RESTRICOES, body.id, {
        ativo: isAtivo,
        updated_at: new Date().toISOString()
      });
      return jsonResponse({ success: true, data: updated });
    }

    if (action === "deleteRestricaoAtividade") {
      const success = deleteRow(SHEETS.RESTRICOES, body.id);
      return jsonResponse({ success });
    }

    if (action === "deleteRestricoesAtividadesBulk") {
      const count = deleteRowsBulk(SHEETS.RESTRICOES, body.ids || []);
      return jsonResponse({ success: true, deletedCount: count });
    }

    return jsonResponse({ success: false, error: "Ação POST desconhecida: " + action }, 400);
  } catch (error) {
    return jsonResponse({ success: false, error: error.message || String(error) }, 500);
  } finally {
    if (lockAcquired) {
      try {
        lock.releaseLock();
      } catch (ignored) {}
    }
  }
}

// ================= HELPERS DE BANCO NA PLANILHA =================

function getSs() {
  // 1. Sempre prioriza a planilha oficial indicada por SPREADSHEET_ID
  if (typeof SPREADSHEET_ID !== "undefined" && SPREADSHEET_ID && SPREADSHEET_ID.trim() !== "") {
    try {
      const explicitSs = SpreadsheetApp.openById(SPREADSHEET_ID.trim());
      if (explicitSs) return explicitSs;
    } catch (e) {
      console.warn("Aviso ao abrir por SPREADSHEET_ID (" + SPREADSHEET_ID + "): " + e.message);
    }
  }
  // 2. Fallback para a planilha ativa do container onde o script está rodando
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return active;
  } catch (e) {}
  throw new Error("Planilha não encontrada pelo ID: " + (typeof SPREADSHEET_ID !== "undefined" ? SPREADSHEET_ID : "não definido"));
}

function getSheetByGid(gid) {
  const ss = getSs();
  const sheets = ss.getSheets();
  const searchGid = String(gid).trim();
  for (let i = 0; i < sheets.length; i++) {
    if (String(sheets[i].getSheetId()) === searchGid) {
      return sheets[i];
    }
  }
  return null;
}

function getOrCreateSheet(name) {
  const ss = getSs();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

// ================= HELPERS DE UUID E ÍNDICES SEQUENCIAIS =================

/**
 * Gera um identificador UUID v4 canônico em minúsculas
 * Exemplo: '00149c22-e917-4956-bf32-365c76fa4a07'
 */
function generateCanonicalUuid() {
  return Utilities.getUuid().toLowerCase();
}

/**
 * Valida ou gera um UUID v4 canônico
 */
function ensureCanonicalUuid(val) {
  if (val && typeof val === "string") {
    const trimmed = val.trim().toLowerCase();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(trimmed)) {
      return trimmed;
    }
  }
  return generateCanonicalUuid();
}

/**
 * Calcula o próximo índice sequencial (1, 2, 3...) para o campo 'item' de serviços
 */
function getNextServicoItemIndex(sheetName, gerenciaId) {
  const sheet = getSs().getSheetByName(sheetName || SHEETS.SERVICOS);
  if (!sheet) return 1;
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return 1;
  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const itemColIdx = headers.indexOf("item");
  const gerColIdx = headers.indexOf("gerencia_id");
  if (itemColIdx === -1) return 1;

  const itemVals = sheet.getRange(2, itemColIdx + 1, lastRow - 1, 1).getValues();
  const gerVals = (gerColIdx !== -1 && gerenciaId) ? sheet.getRange(2, gerColIdx + 1, lastRow - 1, 1).getValues() : null;
  const targetGer = gerenciaId ? String(gerenciaId).trim().toLowerCase() : null;

  let maxIdx = 0;
  for (let i = 0; i < itemVals.length; i++) {
    if (gerVals && targetGer && String(gerVals[i][0] || "").trim().toLowerCase() !== targetGer) {
      continue;
    }
    const val = parseInt(itemVals[i][0], 10);
    if (!isNaN(val) && val > maxIdx) {
      maxIdx = val;
    }
  }
  return maxIdx + 1;
}

// ================= SANITIZAÇÃO DE DADOS E FORMATAÇÃO =================

const NUMERIC_COLS = [
  "valor_unitario",
  "qtd_estimada",
  "estimativa_valor",
  "dotacao_orcamentaria",
  "dotacao",
  "valor_estimado",
  "item",
  "codigo",
  "ano"
];

/**
 * Converte com máxima precisão valores para número seguro
 * Corrige valores que o Excel/Sheets converteu em datas (ex: 3329-10-01T03:00:00.000Z -> 3329.10)
 * Remove 'R$', espaços, formata vírgula e ponto pt-BR
 */
function parseSafeNumberGAS(val, fallback) {
  const def = fallback !== undefined ? fallback : 0;
  if (val === null || val === undefined || val === "") return def;
  if (typeof val === "number") return isNaN(val) ? def : val;
  if (val instanceof Date || (val && typeof val.getFullYear === "function")) {
    const yr = val.getFullYear();
    const mo = val.getMonth() + 1;
    const day = val.getDate();
    if (day <= 2 && yr >= 1000) {
      return yr + (mo / 100);
    }
    return val.getTime ? val.getTime() : def;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return def;
    // Não converter objetos JSON stringificados
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) return val;
    if (trimmed.includes("T") && (trimmed.includes("Z") || trimmed.includes("+") || trimmed.includes("-"))) {
      const m = trimmed.match(/^(\d{1,6})-(\d{2})/);
      if (m) {
        const rec = parseFloat(m[1] + "." + m[2]);
        if (!isNaN(rec)) return rec;
      }
    }
    const clean = trimmed.replace(/[R$\s]/g, "");
    if (!clean) return def;
    if (clean.includes(",")) {
      const normalized = clean.replace(/\./g, "").replace(",", ".");
      const n = parseFloat(normalized);
      return isNaN(n) ? def : n;
    }
    const n = parseFloat(clean);
    return isNaN(n) ? def : n;
  }
  const n = Number(val);
  return isNaN(n) ? def : n;
}

function formatCellSafe(colHeader, val) {
  if (val === null || val === undefined) return "";
  const h = String(colHeader).trim().toLowerCase();

  // Colunas de dados complexos, JSON ou texto livre
  if (h === "valor" || h === "detalhes" || h === "chave" || h === "descricao" || h === "objeto" || h === "justificativa") {
    if (typeof val === "object") return JSON.stringify(val);
    if (typeof val === "string") {
      const trimmed = val.trim();
      // Protege contra formula injection se começar com =, +, @ ou - seguido de letra
      if (trimmed.startsWith("=") || trimmed.startsWith("+") || trimmed.startsWith("@") || (trimmed.startsWith("-") && trimmed.length > 1 && isNaN(Number(trimmed)))) {
        return "'" + val;
      }
    }
    return val;
  }

  if (typeof val === "string" && (val.trim().startsWith("{") || val.trim().startsWith("["))) {
    return val;
  }

  // Proteção contra Formula / CSV Injection em campos de texto livre
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed.startsWith("=") || trimmed.startsWith("+") || trimmed.startsWith("@") || (trimmed.startsWith("-") && trimmed.length > 1 && isNaN(Number(trimmed)))) {
      return "'" + val;
    }
  }

  // Índice sequencial de itens (1, 2, 3...)
  if (h === "item") {
    const n = parseInt(val, 10);
    return isNaN(n) ? 1 : n;
  }

  // Código numérico
  if (h === "codigo") {
    const n = parseInt(val, 10);
    return isNaN(n) ? 0 : n;
  }

  // Colunas numéricas e financeiras
  if (NUMERIC_COLS.indexOf(h) !== -1) {
    return parseSafeNumberGAS(val, 0);
  }

  // Booleanos
  if (["ativo", "ativa", "is_active", "is_ativo"].indexOf(h) !== -1) {
    if (val === true || String(val).toLowerCase() === "true" || String(val) === "1" || String(val).toUpperCase() === "VERDADEIRO") {
      return true;
    }
    return false;
  }

  // Datas
  if (val instanceof Date) {
    return val.toISOString();
  }

  return val;
}

/**
 * Lê uma aba e retorna array de objetos com cabeçalhos normalizados para minúsculas
 */
function getSheetData(sheetName) {
  const sheet = getSs().getSheetByName(sheetName);
  if (!sheet) return [];
  const range = sheet.getDataRange();
  const values = range.getValues();
  if (values.length <= 1) return [];

  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const rows = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (row.every(cell => cell === "" || cell === null)) continue;
    const obj = {};
    headers.forEach((h, colIdx) => {
      let cellVal = formatCellSafe(h, row[colIdx]);
      // Remove apóstrofo de proteção de fórmula ao ler para o front-end
      if (typeof cellVal === "string" && cellVal.startsWith("'") && (cellVal.startsWith("'=") || cellVal.startsWith("'+") || cellVal.startsWith("'@") || cellVal.startsWith("'-"))) {
        cellVal = cellVal.slice(1);
      }
      obj[h] = cellVal;
    });
    rows.push(obj);
  }
  return rows;
}

/**
 * Leitura ultra-rápida de solicitações com algoritmo de fusão de blocos contíguos (< 1.5s em 107k linhas)
 */
function getSolicitacoesFast(params) {
  const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1) return [];

  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const gerColIdx = headers.indexOf("gerencia_id");
  const dirColIdx = headers.indexOf("diretoria_id");
  const perColIdx = headers.indexOf("periodo_id");
  const statusColIdx = headers.indexOf("status");
  const qtdColIdx = headers.indexOf("qtd_estimada");

  const targetGer = params.gerencia_id ? String(params.gerencia_id).trim().toLowerCase() : null;
  const targetDir = params.diretoria_id ? String(params.diretoria_id).trim().toLowerCase() : null;
  const targetPer = params.periodo_id ? String(params.periodo_id).trim().toLowerCase() : null;
  const targetStatuses = params.status ? params.status.split(",").map(s => s.trim().toLowerCase()) : null;
  const activeOnly = params.active_only === "true" || params.with_quantity === "true";

  // Escolhe a coluna mais seletiva para varredura inicial (1 coluna de 107k linhas leva ~150ms)
  let filterColIdx = -1;
  let targetValsList = null;
  let singleTargetVal = null;

  if (targetStatuses && statusColIdx !== -1) {
    // Status é extremamente seletivo (~1.200 linhas entre 107k)
    filterColIdx = statusColIdx;
    targetValsList = targetStatuses;
  } else if (targetGer && gerColIdx !== -1) {
    // Gerência isola para ~2.300 linhas
    filterColIdx = gerColIdx;
    singleTargetVal = targetGer;
  } else if (targetDir && dirColIdx !== -1) {
    filterColIdx = dirColIdx;
    singleTargetVal = targetDir;
  }

  if (filterColIdx !== -1) {
    const colValues = sheet.getRange(2, filterColIdx + 1, lastRow - 1, 1).getValues();
    const matchingRowIndices = [];
    for (let i = 0; i < colValues.length; i++) {
      const cellVal = String(colValues[i][0] || "").trim().toLowerCase();
      const isMatch = targetValsList ? targetValsList.includes(cellVal) : (cellVal === singleTargetVal);
      if (isMatch) {
        matchingRowIndices.push(i + 2); // Linha base 1
      }
    }

    if (matchingRowIndices.length === 0) return [];

    // FUSÃO DE BLOCOS: Se duas linhas têm distância <= 150 linhas, junta em um único bloco de leitura contínua.
    // Isso reduz centenas/milhares de chamadas a getRange para apenas 2 a 5 chamadas ultra-rápidas!
    const MERGE_GAP = 150;
    const mergedBlocks = [];
    let curStart = matchingRowIndices[0];
    let curEnd = matchingRowIndices[0];

    for (let k = 1; k < matchingRowIndices.length; k++) {
      const rNum = matchingRowIndices[k];
      if (rNum - curEnd <= MERGE_GAP) {
        curEnd = rNum;
      } else {
        mergedBlocks.push({ start: curStart, count: curEnd - curStart + 1 });
        curStart = rNum;
        curEnd = rNum;
      }
    }
    mergedBlocks.push({ start: curStart, count: curEnd - curStart + 1 });

    const results = [];
    for (let b = 0; b < mergedBlocks.length; b++) {
      const chunk = sheet.getRange(mergedBlocks[b].start, 1, mergedBlocks[b].count, lastCol).getValues();
      for (let r = 0; r < chunk.length; r++) {
        const row = chunk[r];
        if (targetPer && perColIdx !== -1 && String(row[perColIdx] || "").trim().toLowerCase() !== targetPer) continue;
        if (targetDir && dirColIdx !== -1 && String(row[dirColIdx] || "").trim().toLowerCase() !== targetDir) continue;
        if (targetGer && gerColIdx !== -1 && String(row[gerColIdx] || "").trim().toLowerCase() !== targetGer) continue;
        if (targetStatuses && statusColIdx !== -1 && !targetStatuses.includes(String(row[statusColIdx] || "").trim().toLowerCase())) continue;
        if (activeOnly && qtdColIdx !== -1) {
          const q = parseSafeNumberGAS(row[qtdColIdx]);
          const st = statusColIdx !== -1 ? String(row[statusColIdx] || "").trim().toLowerCase() : "";
          if (q <= 0 && st === "rascunho") continue;
        }

        const obj = {};
        headers.forEach((h, colIdx) => {
          obj[h] = formatCellSafe(h, row[colIdx]);
        });
        results.push(obj);
      }
    }
    return results;
  }

  // Se não filtrado por coluna e planilha for grande, carrega prévia segura para não estourar tempo
  if (lastRow > 5000) {
    const previewChunk = sheet.getRange(2, 1, Math.min(2500, lastRow - 1), lastCol).getValues();
    const results = [];
    for (let i = 0; i < previewChunk.length; i++) {
      const row = previewChunk[i];
      if (row.every(cell => cell === "" || cell === null)) continue;
      const obj = {};
      headers.forEach((h, colIdx) => {
        obj[h] = formatCellSafe(h, row[colIdx]);
      });
      results.push(obj);
    }
    return results;
  }

  return getSheetData(SHEETS.SOLICITACOES);
}

/**
 * Contagem ultra-rápida de solicitações agrupadas por diretoria (lê apenas 2 colunas de 107k linhas)
 */
function getSolicitacoesCountByDiretoria() {
  const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
  if (!sheet) return {};
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return {};

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim().toLowerCase());
  const dirColIdx = headers.indexOf("diretoria_id");
  const qtdColIdx = headers.indexOf("qtd_estimada");
  if (dirColIdx === -1) return {};

  const dirValues = sheet.getRange(2, dirColIdx + 1, lastRow - 1, 1).getValues();
  const qtdValues = qtdColIdx !== -1 ? sheet.getRange(2, qtdColIdx + 1, lastRow - 1, 1).getValues() : null;

  const counts = {};
  for (let i = 0; i < dirValues.length; i++) {
    const dirId = String(dirValues[i][0] || "").trim();
    if (!dirId) continue;
    if (qtdValues) {
      const q = Number(qtdValues[i][0] || 0);
      if (q <= 0) continue;
    }
    counts[dirId] = (counts[dirId] || 0) + 1;
  }
  return counts;
}

function normalizeUnitForSignatureGAS(un) {
  const u = String(un || "").trim().toLowerCase();
  if (!u || u === "un" || u === "und" || u === "unid" || u === "unidade") return "un";
  return u;
}

function addUniqueSigGAS(map, key, obj) {
  if (!key) return;
  if (map.has(key)) {
    map.set(key, null);
  } else {
    map.set(key, obj);
  }
}

/**
 * Hidrata as solicitações com código e descrição do catálogo de materiais
 * Garante que s.codigo nunca seja 0 e s.descricao nunca seja 'Material não especificado' quando existir no catálogo
 * Sempre anexa o objeto aninhado s.item = { id, codigo, descricao, categoria, unidade, valor_unitario }
 */
function hydrateSolicitacoesWithCatalog(solicitacoes) {
  if (!solicitacoes || solicitacoes.length === 0) return solicitacoes;

  const catalogSheet = getSs().getSheetByName(SHEETS.ITENS_CATALOGO);
  if (!catalogSheet) return solicitacoes;

  const catLastRow = catalogSheet.getLastRow();
  const catLastCol = catalogSheet.getLastColumn();
  if (catLastRow <= 1) return solicitacoes;

  // Lê todos os dados do catálogo em 1 única chamada direta
  const catValues = catalogSheet.getRange(1, 1, catLastRow, catLastCol).getValues();
  const catHeaders = catValues[0].map(h => String(h).trim().toLowerCase());
  const idIdx = catHeaders.indexOf("id");
  const codeIdx = catHeaders.indexOf("codigo");
  const descIdx = catHeaders.indexOf("descricao");
  const catIdx = catHeaders.indexOf("categoria");
  const unIdx = catHeaders.indexOf("unidade");
  const valIdx = catHeaders.indexOf("valor_unitario");

  const catalogMap = new Map();
  const uniqueSigMap = new Map();
  for (let i = 1; i < catValues.length; i++) {
    const row = catValues[i];
    const rowId = idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
    const rowCode = codeIdx !== -1 ? parseInt(row[codeIdx], 10) || 0 : 0;
    const catObj = {
      id: rowId,
      codigo: rowCode,
      descricao: descIdx !== -1 ? String(row[descIdx] || "").trim() : "",
      categoria: catIdx !== -1 ? String(row[catIdx] || "").trim() : "MATERIAIS DE CUSTEIO",
      unidade: unIdx !== -1 ? String(row[unIdx] || "").trim() : "UND",
      valor_unitario: valIdx !== -1 ? parseSafeNumberGAS(row[valIdx]) : 0
    };
    if (rowId) catalogMap.set(rowId, catObj);
    if (rowCode > 0) {
      catalogMap.set(String(rowCode), catObj);
      catalogMap.set("item-" + rowCode, catObj);
      if (catObj.descricao && catObj.valor_unitario > 0) {
        const catLow = String(catObj.categoria || "").trim().toLowerCase();
        const unLow = normalizeUnitForSignatureGAS(catObj.unidade);
        const valFixed = Number(catObj.valor_unitario).toFixed(2);
        addUniqueSigGAS(uniqueSigMap, `${catLow}|${unLow}|${valFixed}`, catObj);
        addUniqueSigGAS(uniqueSigMap, `${catLow}|${valFixed}`, catObj);
      }
    }
  }

  // Mapeamento de gerências para preencher a sigla correta
  const gerSheet = getSs().getSheetByName(SHEETS.GERENCIAS);
  const gerMap = new Map();
  if (gerSheet && gerSheet.getLastRow() > 1) {
    const gerValues = gerSheet.getRange(1, 1, gerSheet.getLastRow(), gerSheet.getLastColumn()).getValues();
    const gHeaders = gerValues[0].map(h => String(h).trim().toLowerCase());
    const gIdIdx = gHeaders.indexOf("id");
    const gSiglaIdx = gHeaders.indexOf("sigla");
    if (gIdIdx !== -1 && gSiglaIdx !== -1) {
      for (let i = 1; i < gerValues.length; i++) {
        const gid = String(gerValues[i][gIdIdx] || "").trim().toLowerCase();
        const gsigla = String(gerValues[i][gSiglaIdx] || "").trim();
        if (gid && gsigla) gerMap.set(gid, gsigla);
      }
    }
  }

  // Mapeamento de diretorias para preencher a sigla correta
  const dirSheet = getSs().getSheetByName(SHEETS.DIRETORIAS);
  const dirMap = new Map();
  if (dirSheet && dirSheet.getLastRow() > 1) {
    const dirValues = dirSheet.getRange(1, 1, dirSheet.getLastRow(), dirSheet.getLastColumn()).getValues();
    const dHeaders = dirValues[0].map(h => String(h).trim().toLowerCase());
    const dIdIdx = dHeaders.indexOf("id");
    const dSiglaIdx = dHeaders.indexOf("sigla");
    if (dIdIdx !== -1 && dSiglaIdx !== -1) {
      for (let i = 1; i < dirValues.length; i++) {
        const did = String(dirValues[i][dIdIdx] || "").trim().toLowerCase();
        const dsigla = String(dirValues[i][dSiglaIdx] || "").trim();
        if (did && dsigla) dirMap.set(did, dsigla);
        if (dsigla) dirMap.set(dsigla.toLowerCase(), dsigla);
      }
    }
  }

  return solicitacoes
    .map(s => {
    const rawCode = s.codigo ? parseInt(s.codigo, 10) || 0 : 0;
    const rawDesc = s.descricao ? String(s.descricao).trim() : "";
    const isDescDefault = !rawDesc || rawDesc.toLowerCase() === "material não especificado" || rawDesc.toLowerCase() === "diversos";
    const itemIdStr = s.item_id ? String(s.item_id).trim().toLowerCase() : "";
    const synthMatch = itemIdStr.match(/^item-(\d+)$/);
    const synthCode = synthMatch ? (parseInt(synthMatch[1], 10) || 0) : 0;

    let cat = null;
    if (itemIdStr) {
      cat = catalogMap.get(itemIdStr);
    }
    if (!cat && rawCode > 0) {
      cat = catalogMap.get(String(rawCode));
    }
    if (!cat && synthCode > 0) {
      cat = catalogMap.get(String(synthCode));
    }
    if (!cat && rawCode === 0 && isDescDefault) {
      const sVal = s.valor_unitario !== undefined && s.valor_unitario !== "" ? parseSafeNumberGAS(s.valor_unitario) : 0;
      if (sVal > 0) {
        const catLow = String(s.categoria || "MATERIAIS DE CUSTEIO").trim().toLowerCase();
        const unLow = normalizeUnitForSignatureGAS(s.unidade || "UND");
        const valFixed = Number(sVal).toFixed(2);
        cat = uniqueSigMap.get(`${catLow}|${unLow}|${valFixed}`) || uniqueSigMap.get(`${catLow}|${valFixed}`) || null;
      }
    }

    const finalCode = (cat && cat.codigo > 0) ? cat.codigo : rawCode;
    const finalDesc = (cat && cat.descricao && cat.descricao.trim().length > 0) ? cat.descricao : (rawDesc || "Material não especificado");
    const finalCat = (cat && cat.categoria && cat.categoria !== "diversos") ? cat.categoria : ((s.categoria && s.categoria !== "diversos") ? s.categoria : "MATERIAIS DE CUSTEIO");
    const finalUn = (cat && cat.unidade) ? cat.unidade : (s.unidade || "UND");
    const finalVal = (cat && cat.valor_unitario !== undefined && Number(cat.valor_unitario) > 0)
      ? parseSafeNumberGAS(cat.valor_unitario)
      : (s.valor_unitario !== undefined && s.valor_unitario !== "" && Number(s.valor_unitario) > 0 ? parseSafeNumberGAS(s.valor_unitario) : 0);
    const finalGerencia = (s.gerencia_id && gerMap.get(String(s.gerencia_id).trim().toLowerCase())) || s.gerencia || "";
    const finalDirSigla = (s.diretoria_id && dirMap.get(String(s.diretoria_id).trim().toLowerCase())) || s.diretoria_sigla || "";

    return {
      ...s,
      gerencia: finalGerencia,
      diretoria_sigla: finalDirSigla,
      diretorias: { sigla: finalDirSigla },
      codigo: finalCode,
      descricao: finalDesc,
      categoria: finalCat,
      unidade: finalUn,
      valor_unitario: finalVal,
      item: {
        id: s.item_id || (cat ? cat.id : s.id),
        codigo: finalCode,
        descricao: finalDesc,
        categoria: finalCat,
        unidade: finalUn,
        valor_unitario: finalVal
      }
    };
  })
  .filter(s => (parseInt(s.codigo, 10) > 0) || !isPlaceholderMaterialDescGAS(s.descricao));
}

function buildCatalogLookupForGAS() {
  const catalogSheet = getSs().getSheetByName(SHEETS.ITENS_CATALOGO);
  const byId = new Map();
  const byCode = new Map();
  const byDesc = new Map();
  const byUniqueSig = new Map();
  if (!catalogSheet || catalogSheet.getLastRow() <= 1) {
    return { byId, byCode, byDesc, byUniqueSig };
  }
  const catValues = catalogSheet.getRange(1, 1, catalogSheet.getLastRow(), catalogSheet.getLastColumn()).getValues();
  const catHeaders = catValues[0].map(h => String(h).trim().toLowerCase());
  const idIdx = catHeaders.indexOf("id");
  const codeIdx = catHeaders.indexOf("codigo");
  const descIdx = catHeaders.indexOf("descricao");
  const catIdx = catHeaders.indexOf("categoria");
  const unIdx = catHeaders.indexOf("unidade");
  const valIdx = catHeaders.indexOf("valor_unitario");

  for (let i = 1; i < catValues.length; i++) {
    const row = catValues[i];
    const rowId = idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
    const rowCode = codeIdx !== -1 ? parseInt(row[codeIdx], 10) || 0 : 0;
    const obj = {
      id: idIdx !== -1 ? String(row[idIdx] || "").trim() : "",
      codigo: rowCode,
      descricao: descIdx !== -1 ? String(row[descIdx] || "").trim() : "",
      categoria: catIdx !== -1 ? String(row[catIdx] || "").trim() : "MATERIAIS DE CUSTEIO",
      unidade: unIdx !== -1 ? String(row[unIdx] || "").trim() : "UND",
      valor_unitario: valIdx !== -1 ? parseSafeNumberGAS(row[valIdx]) : 0
    };
    if (rowId) byId.set(rowId, obj);
    if (rowCode > 0) {
      byCode.set(String(rowCode), obj);
      byId.set("item-" + rowCode, obj);
      if (obj.descricao) {
        addUniqueSigGAS(byDesc, obj.descricao.toLowerCase(), obj);
      }
      if (obj.descricao && obj.valor_unitario > 0) {
        const catLow = String(obj.categoria || "").trim().toLowerCase();
        const unLow = normalizeUnitForSignatureGAS(obj.unidade);
        const valFixed = Number(obj.valor_unitario).toFixed(2);
        addUniqueSigGAS(byUniqueSig, `${catLow}|${unLow}|${valFixed}`, obj);
        addUniqueSigGAS(byUniqueSig, `${catLow}|${valFixed}`, obj);
      }
    }
  }
  return { byId, byCode, byDesc, byUniqueSig };
}

function hydrateSolicitacaoPayloadWithCatalog(item) {
  if (!item || typeof item !== "object") return item;
  const rawCode = item.codigo ? parseInt(item.codigo, 10) || 0 : 0;
  const rawDesc = item.descricao ? String(item.descricao).trim() : "";
  const isDescDefault = !rawDesc || rawDesc.toLowerCase() === "material não especificado" || rawDesc.toLowerCase() === "diversos";

  if (rawCode > 0 && !isDescDefault) return item;

  const { byId, byCode, byUniqueSig } = buildCatalogLookupForGAS();
  const itemIdStr = item.item_id ? String(item.item_id).trim().toLowerCase() : "";
  const synthMatch = itemIdStr.match(/^item-(\d+)$/);
  const synthCode = synthMatch ? (parseInt(synthMatch[1], 10) || 0) : 0;

  let cat = null;
  if (itemIdStr) cat = byId.get(itemIdStr) || null;
  if (!cat && rawCode > 0) cat = byCode.get(String(rawCode)) || null;
  if (!cat && synthCode > 0) cat = byCode.get(String(synthCode)) || null;
  if (!cat && rawCode === 0 && isDescDefault && item.valor_unitario !== undefined) {
    const val = parseSafeNumberGAS(item.valor_unitario);
    if (val > 0) {
      const catLow = String(item.categoria || "MATERIAIS DE CUSTEIO").trim().toLowerCase();
      const unLow = normalizeUnitForSignatureGAS(item.unidade || "UND");
      const valFixed = Number(val).toFixed(2);
      cat = byUniqueSig.get(`${catLow}|${unLow}|${valFixed}`) || byUniqueSig.get(`${catLow}|${valFixed}`) || null;
    }
  }

  if (!cat) return item;

  const out = Object.assign({}, item);
  if ((!out.item_id || out.item_id === "") && cat.id) out.item_id = cat.id;
  if (!(parseInt(out.codigo, 10) > 0) && cat.codigo > 0) out.codigo = cat.codigo;
  if (isDescDefault && cat.descricao) out.descricao = cat.descricao;
  if ((!out.categoria || String(out.categoria).toLowerCase() === "diversos") && cat.categoria) out.categoria = cat.categoria;
  if (!out.unidade && cat.unidade) out.unidade = cat.unidade;
  return out;
}

function isPlaceholderMaterialDescGAS(desc) {
  const low = String(desc || "").trim().toLowerCase();
  return (
    !low ||
    low === "material não especificado" ||
    low === "material nao especificado" ||
    low === "não identificado" ||
    low === "nao identificado" ||
    low === "diversos"
  );
}

function buildLogMetadataMapForGAS() {
  const logSheet = getSs().getSheetByName(SHEETS.LOG_ATIVIDADES);
  const map = new Map();
  if (!logSheet || logSheet.getLastRow() <= 1) return map;

  const values = logSheet.getRange(1, 1, logSheet.getLastRow(), logSheet.getLastColumn()).getValues();
  const headers = values[0].map(h => String(h).trim().toLowerCase());
  const tabIdx = headers.indexOf("tabela_afetada");
  const regIdx = headers.indexOf("registro_id");
  const detIdx = headers.indexOf("detalhes");
  if (detIdx === -1) return map;

  for (let i = 1; i < values.length; i++) {
    if (tabIdx !== -1 && String(values[i][tabIdx] || "").trim().toLowerCase() !== "solicitacoes") continue;
    let det = null;
    try {
      const rawDet = values[i][detIdx];
      det = typeof rawDet === "string" ? JSON.parse(rawDet) : rawDet;
    } catch (_e) {
      det = null;
    }
    if (!det || typeof det !== "object") continue;

    if (Array.isArray(det.itens_origem_info)) {
      det.itens_origem_info.forEach(info => {
        if (!info || !info.id) return;
        const k = String(info.id).trim().toLowerCase();
        const prev = map.get(k) || {};
        map.set(k, {
          item_id: prev.item_id || info.item_id || "",
          codigo: prev.codigo || parseInt(info.codigo || info.item_codigo, 10) || 0,
          descricao: prev.descricao || (!isPlaceholderMaterialDescGAS(info.descricao) ? String(info.descricao).trim() : "")
        });
      });
    }

    const regId = regIdx !== -1 ? String(values[i][regIdx] || "").trim().toLowerCase() : "";
    if (!regId || regId.startsWith("bulk")) continue;
    const codigo = parseInt(det.item_codigo || det.codigo, 10) || 0;
    const itemId = det.item_id ? String(det.item_id).trim() : "";
    const desc = !isPlaceholderMaterialDescGAS(det.descricao) ? String(det.descricao).trim() : "";
    if (codigo > 0 || itemId || desc) {
      const prev = map.get(regId) || {};
      map.set(regId, {
        item_id: prev.item_id || itemId,
        codigo: prev.codigo || codigo,
        descricao: prev.descricao || desc
      });
    }
  }
  return map;
}

function repararIdentificacaoSolicitacoesSheet() {
  const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
  if (!sheet || sheet.getLastRow() <= 1) return 0;

  const { byId, byCode, byDesc, byUniqueSig } = buildCatalogLookupForGAS();
  const logMetaMap = buildLogMetadataMapForGAS();
  const range = sheet.getDataRange();
  const data = range.getValues();
  const headers = data[0].map(h => String(h).trim().toLowerCase());

  const idIdx = headers.indexOf("id");
  const itemIdIdx = headers.indexOf("item_id");
  const codIdx = headers.indexOf("codigo");
  const descIdx = headers.indexOf("descricao");
  const catIdx = headers.indexOf("categoria");
  const unIdx = headers.indexOf("unidade");
  const valIdx = headers.indexOf("valor_unitario");
  if (codIdx === -1 && descIdx === -1) return 0;

  let repairedCount = 0;
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const rowId = idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
    const rawCode = codIdx !== -1 ? (parseInt(row[codIdx], 10) || 0) : 0;
    const rawDesc = descIdx !== -1 ? String(row[descIdx] || "").trim() : "";
    const isDescDefault = isPlaceholderMaterialDescGAS(rawDesc);
    if (rawCode > 0 && !isDescDefault) continue;

    const logMeta = rowId ? logMetaMap.get(rowId) : null;
    const itemIdStr = (itemIdIdx !== -1 ? String(row[itemIdIdx] || "").trim().toLowerCase() : "") ||
      (logMeta && logMeta.item_id ? String(logMeta.item_id).trim().toLowerCase() : "");
    const effectiveCode = rawCode > 0 ? rawCode : (logMeta && logMeta.codigo ? logMeta.codigo : 0);
    const synthMatch = itemIdStr.match(/^item-(\d+)$/);
    const synthCode = synthMatch ? (parseInt(synthMatch[1], 10) || 0) : 0;

    let cat =
      (itemIdStr && byId.get(itemIdStr)) ||
      (effectiveCode > 0 && byCode.get(String(effectiveCode))) ||
      (synthCode > 0 && byCode.get(String(synthCode))) ||
      (!isDescDefault && byDesc.get(rawDesc.toLowerCase())) ||
      (logMeta && logMeta.descricao && byDesc.get(logMeta.descricao.toLowerCase())) ||
      null;

    if (!cat && valIdx !== -1) {
      const val = parseSafeNumberGAS(row[valIdx]);
      if (val > 0) {
        const catLow = String((catIdx !== -1 ? row[catIdx] : "") || "MATERIAIS DE CUSTEIO").trim().toLowerCase();
        const unLow = normalizeUnitForSignatureGAS((unIdx !== -1 ? row[unIdx] : "") || "UND");
        const valFixed = Number(val).toFixed(2);
        cat = byUniqueSig.get(`${catLow}|${unLow}|${valFixed}`) || byUniqueSig.get(`${catLow}|${valFixed}`) || null;
      }
    }

    const finalCode = (cat && cat.codigo > 0) ? cat.codigo : effectiveCode;
    const finalDesc = (cat && cat.descricao) ? cat.descricao : ((logMeta && logMeta.descricao) || "");
    const finalItemId = (cat && cat.id) ? cat.id : (logMeta && logMeta.item_id ? logMeta.item_id : "");

    let rowChanged = false;
    if (itemIdIdx !== -1 && !row[itemIdIdx] && finalItemId) {
      sheet.getRange(i + 1, itemIdIdx + 1).setValue(finalItemId);
      rowChanged = true;
    }
    if (codIdx !== -1 && rawCode <= 0 && finalCode > 0) {
      sheet.getRange(i + 1, codIdx + 1).setValue(finalCode);
      rowChanged = true;
    }
    if (descIdx !== -1 && isDescDefault && finalDesc) {
      sheet.getRange(i + 1, descIdx + 1).setValue(finalDesc);
      rowChanged = true;
    }
    if (catIdx !== -1 && cat && cat.categoria && (!row[catIdx] || String(row[catIdx]).toLowerCase() === "diversos")) {
      sheet.getRange(i + 1, catIdx + 1).setValue(cat.categoria);
      rowChanged = true;
    }
    if (unIdx !== -1 && cat && cat.unidade && !row[unIdx]) {
      sheet.getRange(i + 1, unIdx + 1).setValue(cat.unidade);
      rowChanged = true;
    }
    if (rowChanged) repairedCount++;
  }

  Logger.log("repararIdentificacaoSolicitacoesSheet concluído. Linhas reparadas: " + repairedCount);
  return repairedCount;
}

function limparSolicitacoesNaoIdentificadasSheet() {
  const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
  if (!sheet || sheet.getLastRow() <= 1) return 0;

  const { byId, byCode, byDesc, byUniqueSig } = buildCatalogLookupForGAS();
  const data = sheet.getDataRange().getValues();
  const headers = data[0].map(h => String(h).trim().toLowerCase());
  const itemIdIdx = headers.indexOf("item_id");
  const codIdx = headers.indexOf("codigo");
  const descIdx = headers.indexOf("descricao");
  const catIdx = headers.indexOf("categoria");
  const unIdx = headers.indexOf("unidade");
  const valIdx = headers.indexOf("valor_unitario");
  if (codIdx === -1 && descIdx === -1) return 0;

  let deletedCount = 0;
  for (let i = data.length - 1; i >= 1; i--) {
    const row = data[i];
    const rawCode = codIdx !== -1 ? (parseInt(row[codIdx], 10) || 0) : 0;
    const rawDesc = descIdx !== -1 ? String(row[descIdx] || "").trim() : "";
    const isDescDefault = isPlaceholderMaterialDescGAS(rawDesc);
    if (rawCode > 0 || !isDescDefault) continue;

    const itemIdStr = itemIdIdx !== -1 ? String(row[itemIdIdx] || "").trim().toLowerCase() : "";
    const synthMatch = itemIdStr.match(/^item-(\d+)$/);
    const synthCode = synthMatch ? (parseInt(synthMatch[1], 10) || 0) : 0;
    let cat = (itemIdStr && byId.get(itemIdStr)) || (synthCode > 0 && byCode.get(String(synthCode))) || null;
    if (!cat && valIdx !== -1) {
      const val = parseSafeNumberGAS(row[valIdx]);
      if (val > 0) {
        const catLow = String((catIdx !== -1 ? row[catIdx] : "") || "MATERIAIS DE CUSTEIO").trim().toLowerCase();
        const unLow = normalizeUnitForSignatureGAS((unIdx !== -1 ? row[unIdx] : "") || "UND");
        const valFixed = Number(val).toFixed(2);
        cat = byUniqueSig.get(`${catLow}|${unLow}|${valFixed}`) || byUniqueSig.get(`${catLow}|${valFixed}`) || null;
      }
    }
    if (!cat && !byDesc.get(rawDesc.toLowerCase())) {
      sheet.deleteRow(i + 1);
      deletedCount++;
    }
  }

  Logger.log("limparSolicitacoesNaoIdentificadasSheet concluído. Linhas removidas: " + deletedCount);
  return deletedCount;
}

function deduplicateSheetRowsFast(sheet, getKeyFn, getScoreFn) {
  if (!sheet || sheet.getLastRow() <= 1) return 0;
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return 0;
  const headers = data[0].map(h => String(h).trim().toLowerCase());

  const bestByKey = new Map();
  const passthrough = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const key = getKeyFn(row, headers);
    if (!key) {
      passthrough.push({ index: i, row });
      continue;
    }
    const score = getScoreFn(row, headers);
    const existing = bestByKey.get(key);
    if (!existing || score > existing.score) {
      bestByKey.set(key, { index: i, row, score });
    }
  }

  const keptEntries = [...Array.from(bestByKey.values()), ...passthrough].sort((a, b) => a.index - b.index);
  const removedCount = (data.length - 1) - keptEntries.length;
  if (removedCount <= 0) return 0;

  const finalRows = [data[0], ...keptEntries.map(e => e.row)];
  sheet.clearContents();
  sheet.getRange(1, 1, finalRows.length, data[0].length).setValues(finalRows);
  return removedCount;
}

function removerServicosDuplicadosSheet() {
  const getServicoScore = (row, headers) => {
    const statusIdx = headers.indexOf("status");
    const valIdx = headers.indexOf("estimativa_valor");
    const dotIdx = headers.indexOf("dotacao_orcamentaria");
    const updIdx = headers.indexOf("updated_at");

    let score = 0;
    const st = statusIdx !== -1 ? String(row[statusIdx] || "").trim().toLowerCase() : "";
    if (st === "aprovado" || st === "em_compra" || st === "concluido") score += 100;
    else if (st === "enviado" || st === "em_analise") score += 50;
    else if (st === "rejeitado") score += 20;
    const val = (valIdx !== -1 ? parseSafeNumberGAS(row[valIdx]) : 0) || (dotIdx !== -1 ? parseSafeNumberGAS(row[dotIdx]) : 0);
    if (val > 0) score += 10;
    const upd = updIdx !== -1 && row[updIdx] ? (new Date(row[updIdx]).getTime() || 0) : 0;
    return score * 1e13 + upd;
  };

  let totalRemoved = 0;

  const servSheet = getSs().getSheetByName(SHEETS.SERVICOS);
  if (servSheet && servSheet.getLastRow() > 1) {
    // Passo 1: deduplicar por ID
    totalRemoved += deduplicateSheetRowsFast(
      servSheet,
      (row, headers) => {
        const idIdx = headers.indexOf("id");
        return idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
      },
      getServicoScore
    );

    // Passo 2: deduplicar apenas quando for realmente o mesmo serviço na mesma gerência/diretoria/período e mesmo objeto
    totalRemoved += deduplicateSheetRowsFast(
      servSheet,
      (row, headers) => {
        const itemIdx = headers.indexOf("item");
        const dirIdx = headers.indexOf("diretoria_id");
        const gerIdx = headers.indexOf("gerencia_id");
        const unidIdx = headers.indexOf("unidade_demandante");
        const perIdx = headers.indexOf("periodo_id");
        const objIdx = headers.indexOf("objeto");
        const contIdx = headers.indexOf("contrato");

        const itemRaw = itemIdx !== -1 ? String(row[itemIdx] || "").trim() : "";
        const itemNorm = /^\d+$/.test(itemRaw) ? String(parseInt(itemRaw, 10)) : itemRaw;
        const dirKey = dirIdx !== -1 ? String(row[dirIdx] || "").trim().toLowerCase() : "";
        const gerKey =
          (gerIdx !== -1 ? String(row[gerIdx] || "").trim().toLowerCase() : "") ||
          (unidIdx !== -1 ? String(row[unidIdx] || "").trim().toLowerCase() : "");
        const perKey = perIdx !== -1 ? String(row[perIdx] || "").trim().toLowerCase() : "";
        const objKey = objIdx !== -1 ? String(row[objIdx] || "").trim().toLowerCase().slice(0, 120) : "";
        const contKey = contIdx !== -1 ? String(row[contIdx] || "").trim().toLowerCase() : "";

        if (itemNorm) return `item|${itemNorm}|${dirKey}|${gerKey}|${perKey}|${objKey}`;
        if (objKey) return `obj|${objKey}|${contKey}|${dirKey}|${gerKey}|${perKey}`;
        return "";
      },
      getServicoScore
    );
  }

  const catServSheet = getSs().getSheetByName(SHEETS.SERVICOS_CATALOGO);
  if (catServSheet && catServSheet.getLastRow() > 1) {
    totalRemoved += deduplicateSheetRowsFast(
      catServSheet,
      (row, headers) => {
        const itemIdx = headers.indexOf("item");
        const itemRaw = itemIdx !== -1 ? String(row[itemIdx] || "").trim() : "";
        const itemNorm = /^\d+$/.test(itemRaw) ? String(parseInt(itemRaw, 10)) : itemRaw;
        if (itemNorm) return `cat-item|${itemNorm}`;
        const idIdx = headers.indexOf("id");
        return idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
      },
      getServicoScore
    );
  }

  Logger.log("removerServicosDuplicadosSheet concluído. Total de linhas duplicadas removidas: " + totalRemoved);
  return totalRemoved;
}

/**
 * Remove linhas duplicadas em TODAS as abas da planilha oficial,
 * preservando sempre o registro mais completo/prioritário de cada aba.
 */
function removerDuplicadosTodaPlanilha() {
  const ss = getSs();
  const sheets = ss.getSheets();
  const porAba = {};
  let totalRemoved = 0;

  const getGenericScore = (row, headers) => {
    const statusIdx = headers.indexOf("status");
    const updIdx = headers.indexOf("updated_at");
    const valIdx = headers.indexOf("estimativa_valor") !== -1
      ? headers.indexOf("estimativa_valor")
      : headers.indexOf("valor_unitario");
    const qtdIdx = headers.indexOf("qtd_estimada");

    let score = 0;
    const st = statusIdx !== -1 ? String(row[statusIdx] || "").trim().toLowerCase() : "";
    if (st === "aprovado" || st === "em_compra" || st === "concluido") score += 100;
    else if (st === "enviado" || st === "em_analise") score += 50;
    else if (st === "rejeitado") score += 20;

    const val = valIdx !== -1 ? parseSafeNumberGAS(row[valIdx]) : 0;
    if (val > 0) score += 10;
    const qtd = qtdIdx !== -1 ? parseSafeNumberGAS(row[qtdIdx]) : 0;
    if (qtd > 0) score += 10;

    let filled = 0;
    for (let c = 0; c < row.length; c++) {
      if (row[c] !== "" && row[c] !== null && row[c] !== undefined) filled++;
    }
    score += Math.min(filled, 9);

    const upd = updIdx !== -1 && row[updIdx] ? (new Date(row[updIdx]).getTime() || 0) : 0;
    return score * 1e13 + upd;
  };

  const getCompositeKeyForSheet = (nameLower, row, headers) => {
    const col = (colName) => {
      const idx = headers.indexOf(colName);
      return idx !== -1 ? String(row[idx] || "").trim() : "";
    };
    const normNum = (v) => (/^\d+$/.test(v) ? String(parseInt(v, 10)) : v.toLowerCase());

    if (nameLower === SHEETS.DIRETORIAS) {
      const s = col("sigla").toLowerCase();
      return s ? `dir|${s}` : "";
    }
    if (nameLower === SHEETS.GERENCIAS) {
      const s = col("sigla").toLowerCase();
      const d = col("diretoria_id").toLowerCase();
      return s ? `ger|${s}|${d}` : "";
    }
    if (nameLower === SHEETS.PERIODOS) {
      const ano = col("ano");
      const nome = col("nome").toLowerCase();
      return (ano || nome) ? `per|${ano}|${nome}` : "";
    }
    if (nameLower === SHEETS.CODIGOS_ACESSO) {
      const cod = col("codigo").toLowerCase();
      return cod ? `codacesso|${cod}` : "";
    }
    if (nameLower === SHEETS.ITENS_CATALOGO) {
      const cod = normNum(col("codigo"));
      return cod && cod !== "0" ? `catmat|${cod}` : "";
    }
    if (nameLower === SHEETS.SERVICOS_CATALOGO) {
      const it = normNum(col("item"));
      return it ? `catserv|${it}` : "";
    }
    if (nameLower === SHEETS.SERVICOS) {
      const it = normNum(col("item"));
      const dir = col("diretoria_id").toLowerCase();
      const ger = col("gerencia_id").toLowerCase() || col("unidade_demandante").toLowerCase();
      const per = col("periodo_id").toLowerCase();
      const obj = col("objeto").toLowerCase().slice(0, 120);
      const cont = col("contrato").toLowerCase();
      if (it) return `serv|${it}|${dir}|${ger}|${per}|${obj}`;
      return obj ? `servobj|${obj}|${cont}|${dir}|${ger}|${per}` : "";
    }
    if (nameLower === SHEETS.SOLICITACOES) {
      const itemRef = col("item_id").toLowerCase() || normNum(col("codigo"));
      const ger = col("gerencia_id").toLowerCase();
      const per = col("periodo_id").toLowerCase();
      return (itemRef && itemRef !== "0" && ger) ? `sol|${itemRef}|${ger}|${per}` : "";
    }
    if (nameLower === SHEETS.ADMIN_CONFIG) {
      const ch = col("chave").toLowerCase();
      return ch ? `cfg|${ch}` : "";
    }
    if (nameLower === SHEETS.RESTRICOES) {
      const key = [
        col("periodo_id").toLowerCase(),
        col("diretoria_id").toLowerCase(),
        col("gerencia_id").toLowerCase(),
        col("modulo").toLowerCase(),
        col("atividade").toLowerCase()
      ].join("|");
      return key !== "||||" ? `rest|${key}` : "";
    }
    if (nameLower === SHEETS.FUNCIONARIOS) {
      const email = col("email").toLowerCase();
      const nome = col("nome").toLowerCase();
      return (email || nome) ? `func|${email || nome}` : "";
    }

    // Demais abas: deduplica linhas exatamente iguais (ignorando coluna id)
    const idIdx = headers.indexOf("id");
    const parts = [];
    for (let c = 0; c < row.length; c++) {
      if (c === idIdx) continue;
      parts.push(String(row[c] === null || row[c] === undefined ? "" : row[c]).trim().toLowerCase());
    }
    const sig = parts.join("|");
    return sig.replace(/\|/g, "") ? `row|${sig}` : "";
  };

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sheet = sheets[sIdx];
    const sheetName = sheet.getName();
    const nameLower = sheetName.trim().toLowerCase();
    if (sheet.getLastRow() <= 1 || sheet.getLastColumn() <= 0) {
      porAba[sheetName] = 0;
      continue;
    }

    let removedInSheet = 0;

    // Passo 1: deduplicar por ID quando existir coluna "id"
    const headerRow = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim().toLowerCase());
    if (headerRow.indexOf("id") !== -1) {
      removedInSheet += deduplicateSheetRowsFast(
        sheet,
        (row, headers) => {
          const idIdx = headers.indexOf("id");
          return idIdx !== -1 ? String(row[idIdx] || "").trim().toLowerCase() : "";
        },
        getGenericScore
      );
    }

    // Passo 2: deduplicar pela chave de negócio da aba
    removedInSheet += deduplicateSheetRowsFast(
      sheet,
      (row, headers) => getCompositeKeyForSheet(nameLower, row, headers),
      getGenericScore
    );

    porAba[sheetName] = removedInSheet;
    totalRemoved += removedInSheet;
  }

  Logger.log("removerDuplicadosTodaPlanilha concluído. Total removido: " + totalRemoved + " | Por aba: " + JSON.stringify(porAba));
  return { totalRemoved, porAba };
}

/**
 * Organiza e padroniza os tipos de dados de TODAS as abas da planilha:
 * - Texto (@): códigos de contrato, IDs, siglas, descrições, objetos, etc.
 * - Data/Hora (dd/MM/yyyy HH:mm:ss) e Data (dd/MM/yyyy)
 * - Valor monetário ("R$" #,##0.00)
 * - Inteiros/Códigos (0) e Quantidades (#,##0)
 */
function organizarFormatosTodaPlanilha(targetSheetName) {
  const ss = getSs();
  const sheets = targetSheetName
    ? [ss.getSheetByName(targetSheetName)].filter(Boolean)
    : ss.getSheets();
  const resumo = {};

  const TEXT_COLS = new Set([
    "id", "item_id", "periodo_id", "diretoria_id", "gerencia_id",
    "diretoria_origem_id", "diretoria_destino_id", "sigla", "nome",
    "descricao", "objeto", "justificativa", "categoria", "unidade",
    "unidade_demandante", "contrato", "contratada", "status", "prioridade",
    "grau_prioridade", "tipo_contratacao", "tipo_origem", "vinculacao",
    "observacao", "justificativa_rejeicao", "dependencia_descricao",
    "chave", "email", "cargo", "cpf", "matricula", "numero_termo"
  ]);

  const CURRENCY_COLS = new Set([
    "valor_unitario", "estimativa_valor", "dotacao_orcamentaria",
    "valor_total", "valor_anterior", "valor_novo", "orcamento", "saldo", "valor"
  ]);

  const CODE_INT_COLS = new Set(["codigo", "item", "ano"]);
  const QTY_COLS = new Set(["qtd_estimada", "quantidade", "qtd"]);
  const DATETIME_COLS = new Set([
    "created_at", "updated_at", "aprovado_em", "enviado_em", "timestamp", "data_hora"
  ]);
  const DATE_COLS = new Set(["inicio", "fim", "previsao_inicio", "data", "prazo"]);

  const parseCurrencySafeGAS = (val) => {
    if (val === null || val === undefined || val === "") return 0;
    if (typeof val === "number") return isNaN(val) ? 0 : Math.round(val * 100) / 100;
    if (val instanceof Date || (val && typeof val.getFullYear === "function")) {
      return Math.round(parseSafeNumberGAS(val, 0) * 100) / 100;
    }
    const s = String(val).trim().replace(/[R$\s]/g, "");
    if (!s) return 0;
    const hasComma = s.includes(",");
    const hasDot = s.includes(".");
    let normalized = s;
    if (hasComma && hasDot) {
      if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
        normalized = s.replace(/\./g, "").replace(",", ".");
      } else {
        normalized = s.replace(/,/g, "");
      }
    } else if (hasComma) {
      normalized = s.replace(",", ".");
    } else if (hasDot) {
      const dotParts = s.split(".");
      if (dotParts.length > 2) {
        normalized = dotParts.join("");
      }
    }
    const n = parseFloat(normalized);
    return isNaN(n) ? 0 : Math.round(n * 100) / 100;
  };

  const parseDateSafeGAS = (val) => {
    if (val instanceof Date && !isNaN(val.getTime())) return val;
    if (typeof val === "string") {
      const s = val.trim();
      if (!s) return null;
      const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?$/);
      if (brMatch) {
        const d = new Date(
          Number(brMatch[3]),
          Number(brMatch[2]) - 1,
          Number(brMatch[1]),
          Number(brMatch[4] || 0),
          Number(brMatch[5] || 0),
          Number(brMatch[6] || 0)
        );
        return isNaN(d.getTime()) ? null : d;
      }
      const parsed = new Date(s);
      return isNaN(parsed.getTime()) ? null : parsed;
    }
    return null;
  };

  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sheet = sheets[sIdx];
    const sheetName = sheet.getName();
    const nameLower = sheetName.trim().toLowerCase();

    // Não reprocessar abas de log (auditoria append-only com JSON grande)
    if (nameLower === SHEETS.LOGS || nameLower === SHEETS.LOGS_ORCAMENTARIOS) {
      resumo[sheetName] = { ignorado: "aba de log" };
      continue;
    }

    try {
      const lastRow = sheet.getLastRow();
      const lastCol = sheet.getLastColumn();
      if (lastRow <= 1 || lastCol <= 0) continue;

      const numRows = lastRow - 1;
      const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || "").trim().toLowerCase());
      let colunasFormatadas = 0;
      let celulasAtualizadas = 0;

      for (let c = 0; c < headers.length; c++) {
        const h = headers[c];
        if (!h) continue;

        let colType = "none";
        if (CURRENCY_COLS.has(h) && !(nameLower === SHEETS.ADMIN_CONFIG && h === "valor")) {
          colType = "currency";
        } else if (CODE_INT_COLS.has(h)) {
          colType = "code";
        } else if (QTY_COLS.has(h)) {
          colType = "qty";
        } else if (DATETIME_COLS.has(h)) {
          colType = "datetime";
        } else if (DATE_COLS.has(h)) {
          colType = "date";
        } else if (TEXT_COLS.has(h) || (nameLower === SHEETS.ADMIN_CONFIG && h === "valor")) {
          colType = "text";
        }

        if (colType === "none") continue;

        const colRange = sheet.getRange(2, c + 1, numRows, 1);

        // Para colunas de texto: apenas aplica formato texto (@) sem reescrever células
        if (colType === "text") {
          colRange.setNumberFormat("@");
          colunasFormatadas++;
          continue;
        }

        // Para valores monetários, códigos, quantidades e datas: normaliza os dados em blocos de 3000 linhas
        const CHUNK_SIZE = 3000;
        for (let startRow = 2; startRow <= lastRow; startRow += CHUNK_SIZE) {
          const rowsInChunk = Math.min(CHUNK_SIZE, lastRow - startRow + 1);
          const chunkRange = sheet.getRange(startRow, c + 1, rowsInChunk, 1);
          const colVals = chunkRange.getValues();
          let changed = false;

          for (let r = 0; r < colVals.length; r++) {
            const raw = colVals[r][0];
            if (colType === "currency") {
              if (raw === "" || raw === null || raw === undefined) continue;
              const parsed = parseCurrencySafeGAS(raw);
              if (typeof raw !== "number" || Math.abs(raw - parsed) > 1e-6) {
                colVals[r][0] = parsed;
                changed = true;
                celulasAtualizadas++;
              }
            } else if (colType === "code") {
              if (raw === "" || raw === null || raw === undefined) continue;
              const n = parseInt(String(raw).trim(), 10);
              if (!isNaN(n) && raw !== n) {
                colVals[r][0] = n;
                changed = true;
                celulasAtualizadas++;
              }
            } else if (colType === "qty") {
              if (raw === "" || raw === null || raw === undefined) continue;
              const parsed = parseSafeNumberGAS(raw, 0);
              if (typeof raw !== "number" || raw !== parsed) {
                colVals[r][0] = parsed;
                changed = true;
                celulasAtualizadas++;
              }
            } else if (colType === "datetime" || colType === "date") {
              if (typeof raw === "string" && raw.trim() !== "") {
                const dt = parseDateSafeGAS(raw);
                if (dt) {
                  colVals[r][0] = dt;
                  changed = true;
                  celulasAtualizadas++;
                }
              }
            }
          }

          if (changed) {
            chunkRange.setValues(colVals);
          }
        }

        if (colType === "currency") {
          colRange.setNumberFormat("#,##0.00").setHorizontalAlignment("right");
        } else if (colType === "code") {
          colRange.setNumberFormat("0").setHorizontalAlignment("center");
        } else if (colType === "qty") {
          colRange.setNumberFormat("#,##0").setHorizontalAlignment("right");
        } else if (colType === "datetime") {
          colRange.setNumberFormat("dd/MM/yyyy HH:mm:ss").setHorizontalAlignment("center");
        } else if (colType === "date") {
          colRange.setNumberFormat("dd/MM/yyyy").setHorizontalAlignment("center");
        }
        colunasFormatadas++;
      }

      resumo[sheetName] = { linhas: numRows, colunasFormatadas, celulasAtualizadas };
    } catch (sheetErr) {
      Logger.log("Aviso ao formatar aba " + sheetName + ": " + sheetErr);
      resumo[sheetName] = { erro: String(sheetErr) };
    }
  }

  Logger.log("organizarFormatosTodaPlanilha concluído: " + JSON.stringify(resumo));
  return resumo;
}

/**
 * Recupera e normaliza registros da aba "servicos" (especialmente aprovados):
 * - Normaliza status ("Aprovado" / " aprovado " -> "aprovado")
 * - Preenche diretoria_id ausente a partir de gerencias (gerencia_id / unidade_demandante)
 * - Preenche periodo_id ausente com o período ativo
 * - Hidrata objeto, tipo_contratacao, contrato, contratada e grau_prioridade vazios a partir de servicos_catalogo
 */
function repararServicosAprovadosSheet() {
  const ss = getSs();
  const sheet = ss.getSheetByName(SHEETS.SERVICOS);
  if (!sheet || sheet.getLastRow() <= 1) return { repairedCount: 0 };

  const gerenciasData = getSheetData(SHEETS.GERENCIAS);
  const periodosData = getSheetData(SHEETS.PERIODOS);
  const servCatData = getSheetData(SHEETS.SERVICOS_CATALOGO);

  const gerToDir = new Map();
  gerenciasData.forEach(g => {
    if (g.id && g.diretoria_id) gerToDir.set(String(g.id).trim().toLowerCase(), String(g.diretoria_id).trim());
    if (g.sigla && g.diretoria_id) gerToDir.set(String(g.sigla).trim().toLowerCase(), String(g.diretoria_id).trim());
  });

  const periodoAtivo = periodosData.find(p => p.ativo === true || String(p.ativo).toLowerCase() === "true") || periodosData[0];
  const defaultPeriodoId = periodoAtivo ? String(periodoAtivo.id || "").trim() : "";

  const catByItem = new Map();
  servCatData.forEach(c => {
    const it = c.item !== undefined && c.item !== null ? String(c.item).trim() : "";
    if (it) {
      catByItem.set(it, c);
      const parsed = parseInt(it, 10);
      if (!isNaN(parsed)) catByItem.set(String(parsed), c);
    }
  });

  const range = sheet.getDataRange();
  const data = range.getValues();
  const headers = data[0].map(h => String(h || "").trim().toLowerCase());

  const idx = (name) => headers.indexOf(name);
  const itemIdx = idx("item");
  const dirIdx = idx("diretoria_id");
  const gerIdx = idx("gerencia_id");
  const unidIdx = idx("unidade_demandante");
  const perIdx = idx("periodo_id");
  const statusIdx = idx("status");
  const objIdx = idx("objeto");
  const tipoIdx = idx("tipo_contratacao");
  const contIdx = idx("contrato");
  const contrIdx = idx("contratada");
  const prioIdx = idx("grau_prioridade");

  let repairedCount = 0;
  let changed = false;

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    let rowChanged = false;

    if (statusIdx !== -1 && row[statusIdx] !== "" && row[statusIdx] !== null) {
      const normStatus = String(row[statusIdx]).trim().toLowerCase();
      if (normStatus && row[statusIdx] !== normStatus) {
        row[statusIdx] = normStatus;
        rowChanged = true;
      }
    }

    if (dirIdx !== -1 && !String(row[dirIdx] || "").trim()) {
      const gerKey = gerIdx !== -1 ? String(row[gerIdx] || "").trim().toLowerCase() : "";
      const unidKey = unidIdx !== -1 ? String(row[unidIdx] || "").trim().toLowerCase() : "";
      const foundDir = (gerKey && gerToDir.get(gerKey)) || (unidKey && gerToDir.get(unidKey)) || "";
      if (foundDir) {
        row[dirIdx] = foundDir;
        rowChanged = true;
      }
    }

    if (perIdx !== -1 && !String(row[perIdx] || "").trim() && defaultPeriodoId) {
      row[perIdx] = defaultPeriodoId;
      rowChanged = true;
    }

    if (itemIdx !== -1) {
      const itemRaw = String(row[itemIdx] || "").trim();
      const parsedItem = parseInt(itemRaw, 10);
      const cat = (itemRaw && catByItem.get(itemRaw)) || (!isNaN(parsedItem) && catByItem.get(String(parsedItem))) || null;
      if (cat) {
        if (objIdx !== -1 && !String(row[objIdx] || "").trim() && cat.objeto) {
          row[objIdx] = cat.objeto;
          rowChanged = true;
        }
        if (tipoIdx !== -1 && !String(row[tipoIdx] || "").trim() && cat.tipo_contratacao) {
          row[tipoIdx] = cat.tipo_contratacao;
          rowChanged = true;
        }
        if (contIdx !== -1 && !String(row[contIdx] || "").trim() && cat.contrato) {
          row[contIdx] = cat.contrato;
          rowChanged = true;
        }
        if (contrIdx !== -1 && !String(row[contrIdx] || "").trim() && cat.contratada) {
          row[contrIdx] = cat.contratada;
          rowChanged = true;
        }
        if (prioIdx !== -1 && !String(row[prioIdx] || "").trim() && cat.grau_prioridade) {
          row[prioIdx] = cat.grau_prioridade;
          rowChanged = true;
        }
      }
    }

    if (rowChanged) {
      repairedCount++;
      changed = true;
    }
  }

  if (changed) {
    range.setValues(data);
  }

  Logger.log("repararServicosAprovadosSheet concluído. Linhas recuperadas: " + repairedCount);
  return { repairedCount };
}

function appendRow(sheetName, obj) {
  const sheet = getOrCreateSheet(sheetName);
  const headersRange = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn()));
  let headers = headersRange.getValues()[0].map(h => String(h).trim().toLowerCase()).filter(Boolean);

  if (!obj.id) {
    obj.id = generateCanonicalUuid();
  } else if (typeof obj.id === "string" && (obj.id.startsWith("item-") || obj.id.startsWith("per-") || obj.id.startsWith("sol-") || obj.id.startsWith("res-"))) {
    // Preserva identificadores com prefixos estáveis
  } else {
    obj.id = ensureCanonicalUuid(obj.id);
  }

  if ((sheetName === SHEETS.SERVICOS || sheetName === SHEETS.SERVICOS_CATALOGO) && (!obj.item || Number(obj.item) <= 0)) {
    obj.item = getNextServicoItemIndex(sheetName, obj.gerencia_id);
  }

  if (headers.length === 0) {
    headers = Object.keys(obj).map(k => k.toLowerCase());
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    let updatedHeaders = false;
    Object.keys(obj).forEach(k => {
      const kLower = k.toLowerCase();
      if (!headers.includes(kLower)) {
        headers.push(kLower);
        updatedHeaders = true;
      }
    });
    if (updatedHeaders) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }

  const rowValues = headers.map(h => {
    const matchKey = Object.keys(obj).find(k => k.toLowerCase() === h);
    const v = matchKey ? obj[matchKey] : undefined;
    return v !== undefined && v !== null ? formatCellSafe(h, v) : "";
  });

  sheet.appendRow(rowValues);
  return obj;
}

function appendRowsBulk(sheetName, objArray) {
  if (!objArray || objArray.length === 0) return 0;
  const sheet = getOrCreateSheet(sheetName);
  const headersRange = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn()));
  let headers = headersRange.getValues()[0].map(h => String(h).trim().toLowerCase()).filter(Boolean);

  let nextItemIdx = (sheetName === SHEETS.SERVICOS || sheetName === SHEETS.SERVICOS_CATALOGO) ? getNextServicoItemIndex(sheetName) : 1;

  objArray.forEach(obj => {
    if (!obj.id) {
      obj.id = generateCanonicalUuid();
    } else if (typeof obj.id === "string" && (obj.id.startsWith("item-") || obj.id.startsWith("per-") || obj.id.startsWith("sol-") || obj.id.startsWith("res-"))) {
      // Preserva identificadores com prefixos estáveis
    } else {
      obj.id = ensureCanonicalUuid(obj.id);
    }
    if ((sheetName === SHEETS.SERVICOS || sheetName === SHEETS.SERVICOS_CATALOGO) && (!obj.item || Number(obj.item) <= 0)) {
      obj.item = nextItemIdx++;
    }
  });

  if (headers.length === 0) {
    headers = Object.keys(objArray[0]).map(k => k.toLowerCase());
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  } else {
    let updatedHeaders = false;
    objArray.forEach(obj => {
      Object.keys(obj).forEach(k => {
        const kLower = k.toLowerCase();
        if (!headers.includes(kLower)) {
          headers.push(kLower);
          updatedHeaders = true;
        }
      });
    });
    if (updatedHeaders) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }

  const rows = objArray.map(obj => {
    return headers.map(h => {
      const matchKey = Object.keys(obj).find(k => k.toLowerCase() === h);
      const v = matchKey ? obj[matchKey] : undefined;
      return v !== undefined && v !== null ? formatCellSafe(h, v) : "";
    });
  });

  const lastRow = sheet.getLastRow();
  sheet.getRange(lastRow + 1, 1, rows.length, headers.length).setValues(rows);
  return rows.length;
}

function updateRow(sheetName, id, updates) {
  const sheet = getOrCreateSheet(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1) return null;

  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const idColIdx = headers.indexOf("id");
  const targetId = String(id).trim().toLowerCase();

  let matchedRowNum = -1;

  if (idColIdx !== -1) {
    const idValues = sheet.getRange(2, idColIdx + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < idValues.length; i++) {
      if (String(idValues[i][0] || "").trim().toLowerCase() === targetId) {
        matchedRowNum = i + 2;
        break;
      }
    }
  }

  // Fallback por coluna codigo ou item se não achou pelo ID
  if (matchedRowNum === -1) {
    const codColIdx = headers.indexOf("codigo");
    const itemColIdx = headers.indexOf("item");
    let altColIdx = -1;
    let altTarget = null;
    if (codColIdx !== -1) {
      altColIdx = codColIdx;
      altTarget = targetId.replace(/^item-/, "");
    } else if (itemColIdx !== -1) {
      altColIdx = itemColIdx;
      altTarget = targetId;
    }
    const updateItemTarget = updates && updates.item !== undefined && updates.item !== null ? String(updates.item).trim() : null;
    const updateCodTarget = updates && updates.codigo !== undefined && updates.codigo !== null ? String(updates.codigo).trim() : null;

    if (altColIdx !== -1 && (altTarget || updateItemTarget || updateCodTarget)) {
      const altValues = sheet.getRange(2, altColIdx + 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < altValues.length; i++) {
        const valStr = String(altValues[i][0] || "").trim().toLowerCase();
        if ((altTarget && valStr === altTarget) ||
            (altColIdx === itemColIdx && updateItemTarget && (valStr === updateItemTarget.toLowerCase() || parseInt(valStr, 10) === parseInt(updateItemTarget, 10))) ||
            (altColIdx === codColIdx && updateCodTarget && (valStr === updateCodTarget.toLowerCase() || parseInt(valStr, 10) === parseInt(updateCodTarget, 10)))) {
          matchedRowNum = i + 2;
          break;
        }
      }
    }
  }

  if (matchedRowNum !== -1) {
    Object.keys(updates).forEach(key => {
      const kLower = key.toLowerCase();
      let colIdx = headers.indexOf(kLower);
      if (colIdx === -1) {
        colIdx = headers.length;
        headers.push(kLower);
        sheet.getRange(1, colIdx + 1).setValue(kLower);
      }
      sheet.getRange(matchedRowNum, colIdx + 1).setValue(formatCellSafe(kLower, updates[key]));
    });
    return { id: targetId, ...updates };
  }

  return null;
}

function updateRowsBulk(sheetName, updatesArray) {
  if (!updatesArray || updatesArray.length === 0) return 0;
  const sheet = getOrCreateSheet(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1) return 0;

  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const idColIdx = headers.indexOf("id");
  const codColIdx = headers.indexOf("codigo");
  const itemColIdx = headers.indexOf("item");
  if (idColIdx === -1 && codColIdx === -1 && itemColIdx === -1) return 0;

  const updateMap = {};
  const codUpdateMap = {};
  const itemUpdateMap = {};
  updatesArray.forEach(u => {
    if (u && u.id) updateMap[String(u.id).trim().toLowerCase()] = u;
    if (u && u.codigo !== undefined && u.codigo !== null && u.codigo !== "") {
      codUpdateMap[String(u.codigo).trim().toLowerCase()] = u;
    }
    if (u && u.item !== undefined && u.item !== null && u.item !== "") {
      itemUpdateMap[String(u.item).trim().toLowerCase()] = u;
    }
  });

  const range = sheet.getDataRange();
  const data = range.getValues();
  let count = 0;

  for (let i = 1; i < data.length; i++) {
    const rowId = idColIdx !== -1 ? String(data[i][idColIdx] || "").trim().toLowerCase() : "";
    const rowCod = codColIdx !== -1 ? String(data[i][codColIdx] || "").trim().toLowerCase() : "";
    const rowItem = itemColIdx !== -1 ? String(data[i][itemColIdx] || "").trim().toLowerCase() : "";

    const updates = (rowId && updateMap[rowId]) ||
                    (rowCod && codUpdateMap[rowCod]) ||
                    (rowItem && itemUpdateMap[rowItem]);

    if (updates) {
      Object.keys(updates).forEach(key => {
        const lowerKey = key.toLowerCase();
        if (lowerKey === "id" && idColIdx !== -1 && data[i][idColIdx]) return;
        const colIdx = headers.indexOf(lowerKey);
        if (colIdx !== -1) {
          data[i][colIdx] = formatCellSafe(key, updates[key]);
        }
      });
      count++;
    }
  }

  if (count > 0) {
    range.setValues(data);
  }
  return count;
}

function deleteRow(sheetName, id) {
  const sheet = getOrCreateSheet(sheetName);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return false;

  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(h => String(h).trim().toLowerCase());
  const idColIdx = headers.indexOf("id");
  const targetId = String(id).trim().toLowerCase();

  if (idColIdx !== -1) {
    const idValues = sheet.getRange(2, idColIdx + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < idValues.length; i++) {
      if (String(idValues[i][0] || "").trim().toLowerCase() === targetId) {
        sheet.deleteRow(i + 2);
        return true;
      }
    }
  }

  // Fallback por coluna codigo ou item se não achou pelo ID
  const codColIdx = headers.indexOf("codigo");
  const itemColIdx = headers.indexOf("item");
  let altColIdx = -1;
  let altTarget = null;
  if (codColIdx !== -1) {
    altColIdx = codColIdx;
    altTarget = targetId.replace(/^item-/, "");
  } else if (itemColIdx !== -1) {
    altColIdx = itemColIdx;
    altTarget = targetId;
  }

  if (altColIdx !== -1 && altTarget) {
    const altValues = sheet.getRange(2, altColIdx + 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < altValues.length; i++) {
      if (String(altValues[i][0] || "").trim().toLowerCase() === altTarget) {
        sheet.deleteRow(i + 2);
        return true;
      }
    }
  }

  return false;
}

function deleteRowsBulk(sheetName, ids) {
  if (!ids || ids.length === 0) return 0;
  const sheet = getOrCreateSheet(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow <= 1 || lastCol === 0) return 0;

  // Lê cabeçalhos para localizar colunas de identificação
  const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  const idColIdx = headers.indexOf("id");
  const codColIdx = headers.indexOf("codigo");
  const itemColIdx = headers.indexOf("item");
  if (idColIdx === -1 && codColIdx === -1 && itemColIdx === -1) return 0;

  const idSet = new Set(ids.map(id => String(id).trim().toLowerCase()));
  const matchesTarget = (rowId, codVal, itemVal) => {
    if (rowId && idSet.has(rowId)) return true;
    if (codColIdx !== -1 && codVal !== undefined && codVal !== null && codVal !== "") {
      const cStr = String(codVal).trim().toLowerCase();
      if (idSet.has(cStr) || idSet.has("item-" + cStr)) return true;
    }
    if (itemColIdx !== -1 && itemVal !== undefined && itemVal !== null && itemVal !== "") {
      const iStr = String(itemVal).trim().toLowerCase();
      if (idSet.has(iStr)) return true;
    }
    return false;
  };

  // CORREÇÃO: Usa sempre deleção reversa de linhas para evitar mismatch de colunas.
  // O método anterior (clearContents + setValues) falhava com:
  // "The number of columns in the data does not match the number of columns in the range"
  // quando a planilha possuía mais colunas que o cabeçalho retornado.
  // A deleção reversa é atômica, segura e não requer reconstrução da planilha.
  const dataRange = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const rowsToDelete = [];

  for (let i = 0; i < dataRange.length; i++) {
    const rowData = dataRange[i];
    const rowId = idColIdx !== -1 ? String(rowData[idColIdx] || "").trim().toLowerCase() : "";
    const codVal = codColIdx !== -1 ? rowData[codColIdx] : null;
    const itemVal = itemColIdx !== -1 ? rowData[itemColIdx] : null;
    if (matchesTarget(rowId, codVal, itemVal)) {
      rowsToDelete.push(i + 2); // +2: índice 1-based e pula o cabeçalho
    }
  }

  if (rowsToDelete.length === 0) return 0;

  // Deleta de trás para frente para não deslocar índices
  for (let k = rowsToDelete.length - 1; k >= 0; k--) {
    sheet.deleteRow(rowsToDelete[k]);
  }

  return rowsToDelete.length;
}

// ================= PROPAGAÇÃO CATÁLOGO -> SOLICITAÇÕES E SERVIÇOS =================

function lookupCodigoFromCatalog(catalogId) {
  if (!catalogId) return null;
  const sheet = getSs().getSheetByName(SHEETS.ITENS_CATALOGO);
  if (!sheet || sheet.getLastRow() <= 1) return null;
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0].map(h => String(h).trim().toLowerCase());
  const idIdx = headers.indexOf("id");
  const codIdx = headers.indexOf("codigo");
  if (idIdx === -1 || codIdx === -1) return null;
  const target = String(catalogId).trim().toLowerCase();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][idIdx] || "").trim().toLowerCase() === target) {
      return vals[i][codIdx];
    }
  }
  return null;
}

function lookupItemFromServicosCatalog(catalogId) {
  if (!catalogId) return null;
  const sheet = getSs().getSheetByName(SHEETS.SERVICOS_CATALOGO);
  if (!sheet || sheet.getLastRow() <= 1) return null;
  const vals = sheet.getDataRange().getValues();
  const headers = vals[0].map(h => String(h).trim().toLowerCase());
  const idIdx = headers.indexOf("id");
  const itemIdx = headers.indexOf("item");
  if (idIdx === -1 || itemIdx === -1) return null;
  const target = String(catalogId).trim().toLowerCase();
  for (let i = 1; i < vals.length; i++) {
    if (String(vals[i][idIdx] || "").trim().toLowerCase() === target) {
      return vals[i][itemIdx];
    }
  }
  return null;
}

function distributeNewCatalogItemToSolicitacoes(catalogItem) {
  try {
    const gerencias = getSheetData(SHEETS.GERENCIAS);
    const periodos = getSheetData(SHEETS.PERIODOS);
    const ativoPeriod = periodos.find(p => p.status === "ativo" || p.status === "aberto" || p.is_active || p.ativo) || periodos[0];
    if (!ativoPeriod || !gerencias || gerencias.length === 0) return;

    const solicitacoes = [];
    gerencias.forEach(g => {
      solicitacoes.push({
        id: generateCanonicalUuid(),
        item_id: catalogItem.id,
        codigo: catalogItem.codigo || 0,
        descricao: catalogItem.descricao || "",
        categoria: catalogItem.categoria || "MATERIAIS DE CUSTEIO",
        unidade: catalogItem.unidade || "UND",
        valor_unitario: parseSafeNumberGAS(catalogItem.valor_unitario, 0),
        qtd_estimada: 0,
        prioridade: "Baixa",
        status: "rascunho",
        gerencia_id: g.id,
        diretoria_id: g.diretoria_id || "",
        periodo_id: ativoPeriod.id,
        created_at: new Date().toISOString()
      });
    });
    if (solicitacoes.length > 0) {
      appendRowsBulk(SHEETS.SOLICITACOES, solicitacoes);
    }
  } catch (err) {
    Logger.log("Erro ao distribuir novo item para solicitacoes: " + err);
  }
}

function distributeNewCatalogServicoToServicos(catalogServico) {
  try {
    const gerencias = getSheetData(SHEETS.GERENCIAS);
    const periodos = getSheetData(SHEETS.PERIODOS);
    const ativoPeriod = periodos.find(p => p.status === "ativo" || p.status === "aberto" || p.is_active || p.ativo) || periodos[0];
    if (!ativoPeriod || !gerencias || gerencias.length === 0) return;

    const targetGerencias = catalogServico.gerencia_id
      ? gerencias.filter(g => String(g.id).toLowerCase() === String(catalogServico.gerencia_id).toLowerCase() || String(g.sigla).toLowerCase() === String(catalogServico.gerencia_id).toLowerCase())
      : gerencias;
    const listToDistribute = targetGerencias.length > 0 ? targetGerencias : gerencias;

    const servicos = [];
    listToDistribute.forEach(g => {
      servicos.push({
        id: generateCanonicalUuid(),
        servico_catalogo_id: catalogServico.id,
        periodo_id: ativoPeriod.id,
        diretoria_id: catalogServico.diretoria_id || g.diretoria_id || "",
        gerencia_id: g.id,
        item: catalogServico.item || 1,
        tipo_contratacao: catalogServico.tipo_contratacao || "Serviço",
        unidade_demandante: g.sigla || "",
        objeto: catalogServico.objeto || "",
        justificativa: catalogServico.justificativa || "",
        previsao_inicio: catalogServico.previsao_inicio || "",
        estimativa_valor: parseSafeNumberGAS(catalogServico.estimativa_valor, 0),
        dotacao_orcamentaria: parseSafeNumberGAS(catalogServico.dotacao_orcamentaria || catalogServico.estimativa_valor, 0),
        grau_prioridade: catalogServico.grau_prioridade || "Médio",
        vinculacao: catalogServico.vinculacao || "Não",
        dependencia_descricao: catalogServico.dependencia_descricao || "",
        contrato: catalogServico.contrato || "",
        contratada: catalogServico.contratada || "",
        status: "rascunho",
        observacao: catalogServico.observacao || "",
        created_at: new Date().toISOString()
      });
    });
    if (servicos.length > 0) {
      appendRowsBulk(SHEETS.SERVICOS, servicos);
    }
  } catch (err) {
    Logger.log("Erro ao distribuir novo servico para servicos: " + err);
  }
}

function propagateItemCatalogoToSolicitacoes(catalogId, updates, catalogCodigo) {
  try {
    const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow <= 1) return;

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
    const itemIdIdx = headers.indexOf("item_id");
    const codIdx = headers.indexOf("codigo");
    const descIdx = headers.indexOf("descricao");
    const catIdx = headers.indexOf("categoria");
    const unIdx = headers.indexOf("unidade");
    const valIdx = headers.indexOf("valor_unitario");

    let resolvedCode = catalogCodigo;
    if ((resolvedCode === undefined || resolvedCode === null || resolvedCode === "") && catalogId) {
      resolvedCode = lookupCodigoFromCatalog(catalogId);
    }

    const targetId = catalogId ? String(catalogId).trim().toLowerCase() : "";
    const targetCode = resolvedCode !== undefined && resolvedCode !== null ? String(resolvedCode).trim() : "";

    const allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    let hasChanges = false;

    for (let i = 0; i < allValues.length; i++) {
      const row = allValues[i];
      const rItemId = itemIdIdx !== -1 ? String(row[itemIdIdx] || "").trim().toLowerCase() : "";
      const rCode = codIdx !== -1 ? String(row[codIdx] || "").trim() : "";

      const match = (targetId && rItemId === targetId) || 
                    (targetCode && rCode === targetCode) ||
                    (targetCode && parseInt(rCode, 10) === parseInt(targetCode, 10));
      if (match) {
        if (updates.descricao !== undefined && descIdx !== -1) {
          row[descIdx] = String(updates.descricao).trim();
          hasChanges = true;
        }
        if (updates.categoria !== undefined && catIdx !== -1) {
          row[catIdx] = String(updates.categoria).trim();
          hasChanges = true;
        }
        if (updates.unidade !== undefined && unIdx !== -1) {
          row[unIdx] = String(updates.unidade).trim();
          hasChanges = true;
        }
        if (updates.valor_unitario !== undefined && valIdx !== -1) {
          row[valIdx] = parseSafeNumberGAS(updates.valor_unitario);
          hasChanges = true;
        }
        if (updates.codigo !== undefined && codIdx !== -1) {
          row[codIdx] = parseInt(updates.codigo, 10) || row[codIdx];
          hasChanges = true;
        }
      }
    }

    if (hasChanges) {
      sheet.getRange(2, 1, lastRow - 1, lastCol).setValues(allValues);
    }
  } catch (err) {
    Logger.log("Erro ao propagar atualizacao para solicitacoes: " + err);
  }
}

function deleteItemFromSolicitacoes(catalogId, catalogCodigo) {
  try {
    const sheet = getSs().getSheetByName(SHEETS.SOLICITACOES);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow <= 1) return;

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
    const itemIdIdx = headers.indexOf("item_id");
    const codIdx = headers.indexOf("codigo");

    let resolvedCode = catalogCodigo;
    if ((resolvedCode === undefined || resolvedCode === null || resolvedCode === "") && catalogId) {
      resolvedCode = lookupCodigoFromCatalog(catalogId);
    }

    const targetId = catalogId ? String(catalogId).trim().toLowerCase() : "";
    const targetCode = resolvedCode !== undefined && resolvedCode !== null ? String(resolvedCode).trim() : "";

    const dataRange = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const rowsToDelete = [];

    for (let i = 0; i < dataRange.length; i++) {
      const row = dataRange[i];
      const rItemId = itemIdIdx !== -1 ? String(row[itemIdIdx] || "").trim().toLowerCase() : "";
      const rCode = codIdx !== -1 ? String(row[codIdx] || "").trim() : "";

      const match = (targetId && rItemId === targetId) || 
                    (targetCode && rCode === targetCode) ||
                    (targetCode && parseInt(rCode, 10) === parseInt(targetCode, 10));
      if (match) {
        rowsToDelete.push(i + 2);
      }
    }

    for (let k = rowsToDelete.length - 1; k >= 0; k--) {
      sheet.deleteRow(rowsToDelete[k]);
    }
  } catch (err) {
    Logger.log("Erro ao remover solicitacoes de item excluido: " + err);
  }
}

function propagateServicoCatalogoToServicos(catalogId, updates, itemNumber) {
  try {
    let resolvedItemNumber = itemNumber;

    if ((resolvedItemNumber === undefined || resolvedItemNumber === null || resolvedItemNumber === "") && catalogId) {
      resolvedItemNumber = lookupItemFromServicosCatalog(catalogId);
    }

    const sheet = getSs().getSheetByName(SHEETS.SERVICOS);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow <= 1) return;

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
    const catIdIdx = headers.indexOf("servico_catalogo_id");
    const itemIdx = headers.indexOf("item");
    const objIdx = headers.indexOf("objeto");
    const tipoIdx = headers.indexOf("tipo_contratacao");
    const valIdx = headers.indexOf("estimativa_valor");
    const dotIdx = headers.indexOf("dotacao_orcamentaria");
    const prioIdx = headers.indexOf("grau_prioridade");
    const vincIdx = headers.indexOf("vinculacao");
    const depIdx = headers.indexOf("dependencia_descricao");
    const contIdx = headers.indexOf("contrato");
    const ctdIdx = headers.indexOf("contratada");
    const gerColIdx = headers.indexOf("gerencia_id");
    const dirColIdx = headers.indexOf("diretoria_id");
    const undIdx = headers.indexOf("unidade_demandante");
    const updIdx = headers.indexOf("updated_at");

    let gerSigla = "";
    if (updates.gerencia_id) {
      const gSheet = getSs().getSheetByName(SHEETS.GERENCIAS);
      if (gSheet && gSheet.getLastRow() > 1) {
        const gData = gSheet.getDataRange().getValues();
        const gHeaders = gData[0].map(h => String(h).trim().toLowerCase());
        const gIdIdx = gHeaders.indexOf("id");
        const gSiglaIdx = gHeaders.indexOf("sigla");
        if (gIdIdx !== -1 && gSiglaIdx !== -1) {
          const targetGId = String(updates.gerencia_id).trim().toLowerCase();
          for (let g = 1; g < gData.length; g++) {
            if (String(gData[g][gIdIdx] || "").trim().toLowerCase() === targetGId) {
              gerSigla = String(gData[g][gSiglaIdx] || "").trim();
              break;
            }
          }
        }
      }
    }

    const targetId = catalogId ? String(catalogId).trim().toLowerCase() : "";
    const targetItem = resolvedItemNumber !== undefined && resolvedItemNumber !== null ? String(resolvedItemNumber).trim() : "";

    const allValues = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    let hasChanges = false;
    let matchCount = 0;

    for (let i = 0; i < allValues.length; i++) {
      const row = allValues[i];
      const rCatId = catIdIdx !== -1 ? String(row[catIdIdx] || "").trim().toLowerCase() : "";
      const rItem = itemIdx !== -1 ? String(row[itemIdx] || "").trim() : "";

      const match = (targetId && rCatId === targetId) || 
                    (targetItem && rItem === targetItem) ||
                    (targetItem && parseInt(rItem, 10) === parseInt(targetItem, 10));
      if (match) {
        matchCount++;
        if (catIdIdx !== -1 && !row[catIdIdx] && catalogId) {
          row[catIdIdx] = catalogId;
          hasChanges = true;
        }
        if (updates.objeto !== undefined && objIdx !== -1) {
          row[objIdx] = String(updates.objeto).trim();
          hasChanges = true;
        }
        if (updates.tipo_contratacao !== undefined && tipoIdx !== -1) {
          row[tipoIdx] = String(updates.tipo_contratacao).trim();
          hasChanges = true;
        }
        if (updates.estimativa_valor !== undefined && valIdx !== -1) {
          row[valIdx] = parseSafeNumberGAS(updates.estimativa_valor);
          hasChanges = true;
        }
        if (updates.dotacao_orcamentaria !== undefined && dotIdx !== -1) {
          row[dotIdx] = parseSafeNumberGAS(updates.dotacao_orcamentaria);
          hasChanges = true;
        }
        if (updates.grau_prioridade !== undefined && prioIdx !== -1) {
          row[prioIdx] = String(updates.grau_prioridade).trim();
          hasChanges = true;
        }
        if (updates.vinculacao !== undefined && vincIdx !== -1) {
          row[vincIdx] = String(updates.vinculacao).trim();
          hasChanges = true;
        }
        if (updates.dependencia_descricao !== undefined && depIdx !== -1) {
          row[depIdx] = updates.dependencia_descricao ? String(updates.dependencia_descricao).trim() : "";
          hasChanges = true;
        }
        if (updates.contrato !== undefined && contIdx !== -1) {
          row[contIdx] = updates.contrato ? String(updates.contrato).trim() : "";
          hasChanges = true;
        }
        if (updates.contratada !== undefined && ctdIdx !== -1) {
          row[ctdIdx] = updates.contratada ? String(updates.contratada).trim() : "";
          hasChanges = true;
        }
        if (updates.gerencia_id !== undefined && gerColIdx !== -1) {
          row[gerColIdx] = String(updates.gerencia_id).trim();
          hasChanges = true;
        }
        if (gerSigla && undIdx !== -1) {
          row[undIdx] = gerSigla;
          hasChanges = true;
        }
        if (updates.diretoria_id !== undefined && dirColIdx !== -1) {
          row[dirColIdx] = String(updates.diretoria_id).trim();
          hasChanges = true;
        }
        if (updIdx !== -1) {
          row[updIdx] = new Date().toISOString();
          hasChanges = true;
        }
      }
    }

    if (hasChanges) {
      sheet.getRange(2, 1, lastRow - 1, lastCol).setValues(allValues);
    }

    if (matchCount === 0 && (catalogId || resolvedItemNumber)) {
      const pSheet = getSs().getSheetByName(SHEETS.PERIODOS);
      let activePerId = "";
      if (pSheet && pSheet.getLastRow() > 1) {
        const pData = pSheet.getDataRange().getValues();
        const pHeaders = pData[0].map(h => String(h).trim().toLowerCase());
        const pIdIdx = pHeaders.indexOf("id");
        if (pIdIdx !== -1) activePerId = String(pData[1][pIdIdx] || "").trim();
      }

      const newServicoRow = {
        id: generateCanonicalUuid(),
        servico_catalogo_id: catalogId || "",
        periodo_id: activePerId,
        diretoria_id: updates.diretoria_id || "",
        gerencia_id: updates.gerencia_id || "",
        item: resolvedItemNumber || updates.item || 1,
        tipo_contratacao: updates.tipo_contratacao || "Serviço",
        unidade_demandante: gerSigla || "",
        objeto: updates.objeto || "",
        justificativa: updates.justificativa || "",
        previsao_inicio: "",
        estimativa_valor: parseSafeNumberGAS(updates.estimativa_valor, 0),
        dotacao_orcamentaria: parseSafeNumberGAS(updates.dotacao_orcamentaria || updates.estimativa_valor, 0),
        grau_prioridade: updates.grau_prioridade || "Médio",
        vinculacao: updates.vinculacao || "Não",
        dependencia_descricao: updates.dependencia_descricao || "",
        contrato: updates.contrato || "",
        contratada: updates.contratada || "",
        status: "rascunho",
        observacao: "",
        created_at: new Date().toISOString()
      };
      appendRow(SHEETS.SERVICOS, newServicoRow);
    }
  } catch (err) {
    Logger.log("Erro ao propagar atualizacao para servicos: " + err);
  }
}

function deleteServicoFromServicos(catalogId, itemNumber) {
  try {
    let resolvedItemNumber = itemNumber;
    if ((resolvedItemNumber === undefined || resolvedItemNumber === null || resolvedItemNumber === "") && catalogId) {
      resolvedItemNumber = lookupItemFromServicosCatalog(catalogId);
    }
    const sheet = getSs().getSheetByName(SHEETS.SERVICOS);
    if (!sheet) return;
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow <= 1) return;

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
    const catIdIdx = headers.indexOf("servico_catalogo_id");
    const itemIdx = headers.indexOf("item");

    const targetId = catalogId ? String(catalogId).trim().toLowerCase() : "";
    const targetItem = resolvedItemNumber !== undefined && resolvedItemNumber !== null ? String(resolvedItemNumber).trim() : "";

    const dataRange = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const rowsToDelete = [];

    for (let i = 0; i < dataRange.length; i++) {
      const row = dataRange[i];
      const rCatId = catIdIdx !== -1 ? String(row[catIdIdx] || "").trim().toLowerCase() : "";
      const rItem = itemIdx !== -1 ? String(row[itemIdx] || "").trim() : "";

      const match = (targetId && rCatId === targetId) || 
                    (targetItem && rItem === targetItem) ||
                    (targetItem && parseInt(rItem, 10) === parseInt(targetItem, 10));
      if (match) {
        rowsToDelete.push(i + 2);
      }
    }

    for (let k = rowsToDelete.length - 1; k >= 0; k--) {
      sheet.deleteRow(rowsToDelete[k]);
    }
  } catch (err) {
    Logger.log("Erro ao remover servicos de catalogo excluido: " + err);
  }
}

// ================= VALIDAÇÃO DE CÓDIGO DE ACESSO =================

function sha256(str) {
  const rawHash = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  let txtHash = "";
  for (let i = 0; i < rawHash.length; i++) {
    let hashVal = rawHash[i];
    if (hashVal < 0) hashVal += 256;
    let byteHex = hashVal.toString(16);
    if (byteHex.length === 1) byteHex = "0" + byteHex;
    txtHash += byteHex;
  }
  return txtHash;
}

function handleValidateAccessCode(code, scope, diretoria_id, gerencia_id) {
  if (!code) return { success: false, error: "Código de acesso vazio" };
  const rawCode = String(code).trim();
  const normalized = rawCode.toLowerCase();
  const hash = sha256(normalized);
  const rawHash = sha256(rawCode);

  const codes = getSheetData(SHEETS.CODIGOS_ACESSO);
  if (!codes || codes.length === 0) {
    return { success: false, error: "Tabela de códigos de acesso vazia ou não encontrada na planilha" };
  }

  // Mapas auxiliares para resolução flexível (UUID <-> Sigla)
  const diretoriasData = getSheetData(SHEETS.DIRETORIAS);
  const gerenciasData = getSheetData(SHEETS.GERENCIAS);

  const dirIdBySigla = {};
  const dirSiglaById = {};
  diretoriasData.forEach(d => {
    const dId = String(d.id || "").trim().toLowerCase();
    const dSigla = String(d.sigla || "").trim().toLowerCase();
    if (dId && dSigla) {
      dirIdBySigla[dSigla] = dId;
      dirSiglaById[dId] = String(d.sigla).trim().toUpperCase();
    }
  });

  const gerIdBySigla = {};
  const gerSiglaById = {};
  gerenciasData.forEach(g => {
    const gId = String(g.id || "").trim().toLowerCase();
    const gSigla = String(g.sigla || "").trim().toLowerCase();
    if (gId && gSigla) {
      gerIdBySigla[gSigla] = gId;
      gerSiglaById[gId] = String(g.sigla).trim().toUpperCase();
    }
  });

  const targetDirId = diretoria_id ? (dirIdBySigla[String(diretoria_id).trim().toLowerCase()] || String(diretoria_id).trim().toLowerCase()) : null;
  const targetDirSigla = diretoria_id ? (dirSiglaById[String(diretoria_id).trim().toLowerCase()] ? dirSiglaById[String(diretoria_id).trim().toLowerCase()].toLowerCase() : String(diretoria_id).trim().toLowerCase()) : null;

  const targetGerId = gerencia_id ? (gerIdBySigla[String(gerencia_id).trim().toLowerCase()] || String(gerencia_id).trim().toLowerCase()) : null;
  const targetGerSigla = gerencia_id ? (gerSiglaById[String(gerencia_id).trim().toLowerCase()] ? gerSiglaById[String(gerencia_id).trim().toLowerCase()].toLowerCase() : String(gerencia_id).trim().toLowerCase()) : null;

  const match = codes.find(c => {
    // Aceitar ativo flexível: true, "true", "TRUE", "VERDADEIRO", 1, "t", "sim", "s" ou vazio/indefinido
    const isAtivo = c.ativo === true || 
                    String(c.ativo).toLowerCase() === "true" || 
                    String(c.ativo).toUpperCase() === "VERDADEIRO" || 
                    String(c.ativo) === "1" || 
                    String(c.ativo).toLowerCase() === "t" ||
                    String(c.ativo).toLowerCase() === "sim" ||
                    String(c.ativo).toLowerCase() === "s" ||
                    c.ativo === "" || c.ativo === undefined || c.ativo === null;
    if (!isAtivo) return false;

    if (scope && String(c.scope || "").toLowerCase() !== String(scope).toLowerCase()) return false;

    // Obtém o valor configurado na coluna codigo_hash da guia codigos_acesso
    const dbHash = String(c.codigo_hash || c["código_hash"] || c.codigo || c.hash || "").trim();
    if (!dbHash) return false;

    const dbHashLower = dbHash.toLowerCase();

    // Valida diretamente contra a coluna codigo_hash:
    // Suporta tanto texto direto/senha simples quanto hash SHA-256
    const isCodeMatch = (
      dbHashLower === hash || 
      dbHashLower === rawHash.toLowerCase() || 
      dbHashLower === normalized || 
      dbHash === rawCode
    );
    if (!isCodeMatch) return false;

    // Se especificada a diretoria_id, valida correspondência (suporta UUID ou Sigla)
    if (targetDirId && c.diretoria_id) {
      const rowDir = String(c.diretoria_id).trim().toLowerCase();
      const rowDirSigla = dirSiglaById[rowDir] ? dirSiglaById[rowDir].toLowerCase() : rowDir;
      const isDirMatch = (rowDir === targetDirId || rowDirSigla === targetDirSigla || rowDir === targetDirSigla || rowDirSigla === targetDirId);
      if (!isDirMatch) {
        return false;
      }
    }

    // Se especificada a gerencia_id, valida correspondência (suporta UUID ou Sigla)
    if (targetGerId && c.gerencia_id) {
      const rowGer = String(c.gerencia_id).trim().toLowerCase();
      const rowGerSigla = gerSiglaById[rowGer] ? gerSiglaById[rowGer].toLowerCase() : rowGer;
      const isGerMatch = (rowGer === targetGerId || rowGerSigla === targetGerSigla || rowGer === targetGerSigla || rowGerSigla === targetGerId);
      if (!isGerMatch) {
        return false;
      }
    }

    return true;
  });

  if (!match) {
    return { success: false, error: "Código de acesso inválido ou inativo" };
  }

  if (match.expira_em && new Date(match.expira_em) < new Date()) {
    return { success: false, error: "Código de acesso expirado" };
  }

  const matchDirId = match.diretoria_id ? String(match.diretoria_id).trim().toLowerCase() : null;
  const matchGerId = match.gerencia_id ? String(match.gerencia_id).trim().toLowerCase() : null;

  return {
    success: true,
    data: {
      id: match.id || null,
      scope: match.scope,
      diretoria_id: match.diretoria_id || null,
      diretoria_sigla: (matchDirId && dirSiglaById[matchDirId]) ? dirSiglaById[matchDirId] : null,
      gerencia_id: match.gerencia_id || null,
      gerencia_sigla: (matchGerId && gerSiglaById[matchGerId]) ? gerSiglaById[matchGerId] : null,
      codigo_hash: match.codigo_hash || null,
      expired_at: match.expira_em || null
    }
  };
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ================= REMOÇÃO DE DUPLICATAS NA PLANILHA =================

/**
 * Remove linhas duplicadas em uma aba com base em uma ou mais colunas-chave.
 * Preserva a primeira ocorrência encontrada e remove fisicamente as subsequentes na planilha.
 */
function deduplicateSheetByKey(sheetName, keyColNames) {
  try {
    const sheet = getSs().getSheetByName(sheetName);
    if (!sheet) return { sheet: sheetName, removed: 0, message: "Aba não encontrada" };
    const lastRow = sheet.getLastRow();
    const lastCol = sheet.getLastColumn();
    if (lastRow <= 2 || lastCol === 0) return { sheet: sheetName, removed: 0, message: "Sem duplicatas possíveis" };

    const headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
    const cols = Array.isArray(keyColNames) ? keyColNames : [keyColNames];
    const colIndices = cols.map(c => headers.indexOf(String(c).trim().toLowerCase())).filter(idx => idx !== -1);

    if (colIndices.length === 0) {
      return { sheet: sheetName, removed: 0, message: "Coluna chave não encontrada nos cabeçalhos" };
    }

    const data = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const seen = {};
    const rowsToDelete = [];

    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      const key = colIndices.map(ci => String(row[ci] || "").trim().toLowerCase()).join("|");
      if (!key) continue;
      if (seen[key]) {
        rowsToDelete.push(i + 2); // +2: índice 1-based e pula o cabeçalho
      } else {
        seen[key] = true;
      }
    }

    if (rowsToDelete.length === 0) {
      return { sheet: sheetName, removed: 0, message: "Nenhuma duplicata encontrada" };
    }

    // Deleta de trás para frente para preservar a integridade dos índices
    for (let k = rowsToDelete.length - 1; k >= 0; k--) {
      sheet.deleteRow(rowsToDelete[k]);
    }

    return { sheet: sheetName, removed: rowsToDelete.length, message: "Duplicatas removidas com sucesso" };
  } catch (err) {
    return { sheet: sheetName, removed: 0, error: err.message || String(err) };
  }
}

function deduplicateAllSheets() {
  const results = {};
  results[SHEETS.DIRETORIAS] = deduplicateSheetByKey(SHEETS.DIRETORIAS, "sigla");
  results[SHEETS.PERIODOS] = deduplicateSheetByKey(SHEETS.PERIODOS, "id");
  results[SHEETS.GERENCIAS] = deduplicateSheetByKey(SHEETS.GERENCIAS, ["diretoria_id", "sigla"]);
  results[SHEETS.CODIGOS_ACESSO] = deduplicateSheetByKey(SHEETS.CODIGOS_ACESSO, ["scope", "diretoria_id", "gerencia_id", "codigo_hash"]);
  return results;
}

// ================= MIGRAÇÃO DA PLANILHA ANTIGA =================

/**
 * Migra todos os dados de todas as abas da planilha anterior para a nova planilha oficial.
 * Origem: 10av2TSqdF6jOanJ-bBscc3I13vpm1W5RALvsgPAnK-o
 * Destino: 1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc
 * 
 * - Preserva a integridade de todas as 26 abas.
 * - Aplica deduplicação automática em diretorias, gerencias, periodos e codigos_acesso.
 * - Copia dados completos com cabeçalhos e valores preservados.
 */
/**
 * OPÇÃO 1: Executar a partir da Planilha Nova (Puxar da Antiga)
 * Caso dê erro de permissão: Certifique-se de que a planilha antiga está com
 * acesso de Editor concedido para a sua conta Google atual.
 */
function migrateAllDataFromOldSpreadsheet() {
  let originSs;
  try {
    // Força o escopo do Google Drive para permitir acesso entre planilhas
    DriveApp.getRootFolder();
    originSs = SpreadsheetApp.openById(ORIGIN_SPREADSHEET_ID);
  } catch (permErr) {
    throw new Error(
      "Sem permissão para acessar a planilha antiga (" + ORIGIN_SPREADSHEET_ID + ").\n" +
      "SOLUÇÃO RECOMENDADA:\n" +
      "1. Abra a planilha antiga e clique em 'Compartilhar' > adicione sua conta Google como Editor, OU\n" +
      "2. Execute a função 'exportDataFromOldToNewSpreadsheet' diretamente na Planilha Antiga (Extensões > Apps Script nela)."
    );
  }
  const targetSs = getSs();
  
  const originSheets = originSs.getSheets();
  const report = {
    startedAt: new Date().toISOString(),
    originSpreadsheetId: ORIGIN_SPREADSHEET_ID,
    targetSpreadsheetId: SPREADSHEET_ID,
    migratedSheets: [],
    errors: []
  };

  for (let i = 0; i < originSheets.length; i++) {
    const originSheet = originSheets[i];
    const sheetName = originSheet.getName();
    const lastRow = originSheet.getLastRow();
    const lastCol = originSheet.getLastColumn();

    try {
      if (lastRow <= 0 || lastCol <= 0) {
        report.migratedSheets.push({ name: sheetName, rows: 0, status: "Vazia ignorada" });
        continue;
      }

      // Lê todos os dados da aba de origem em bloco
      const originValues = originSheet.getRange(1, 1, lastRow, lastCol).getValues();
      let targetSheet = targetSs.getSheetByName(sheetName);
      if (!targetSheet) {
        targetSheet = targetSs.insertSheet(sheetName);
      }

      // Aplica deduplicação inteligente em tabelas estruturais conhecidas
      let finalValues = originValues;
      const lowerName = sheetName.toLowerCase().trim();

      if (lowerName === "diretorias" && originValues.length > 1) {
        const headers = originValues[0].map(h => String(h).trim().toLowerCase());
        const siglaIdx = headers.indexOf("sigla");
        if (siglaIdx !== -1) {
          const seen = {};
          finalValues = [originValues[0]];
          for (let r = 1; r < originValues.length; r++) {
            const row = originValues[r];
            const sigla = String(row[siglaIdx] || "").trim().toUpperCase();
            if (!sigla || seen[sigla]) continue;
            seen[sigla] = true;
            finalValues.push(row);
          }
        }
      } else if (lowerName === "gerencias" && originValues.length > 1) {
        const headers = originValues[0].map(h => String(h).trim().toLowerCase());
        const siglaIdx = headers.indexOf("sigla");
        const dirIdx = headers.indexOf("diretoria_id");
        if (siglaIdx !== -1) {
          const seen = {};
          finalValues = [originValues[0]];
          for (let r = 1; r < originValues.length; r++) {
            const row = originValues[r];
            const sigla = String(row[siglaIdx] || "").trim().toUpperCase();
            const dirId = dirIdx !== -1 ? String(row[dirIdx] || "").trim().toLowerCase() : "";
            const key = (dirId && sigla) ? (dirId + "-" + sigla) : sigla;
            if (!key || seen[key]) continue;
            seen[key] = true;
            finalValues.push(row);
          }
        }
      } else if (lowerName === "periodos" && originValues.length > 1) {
        const headers = originValues[0].map(h => String(h).trim().toLowerCase());
        const idIdx = headers.indexOf("id");
        const nomeIdx = headers.indexOf("nome");
        const seen = {};
        finalValues = [originValues[0]];
        for (let r = 1; r < originValues.length; r++) {
          const row = originValues[r];
          const key = (idIdx !== -1 && row[idIdx]) ? String(row[idIdx]).trim().toLowerCase() : ((nomeIdx !== -1 && row[nomeIdx]) ? String(row[nomeIdx]).trim().toLowerCase() : "");
          if (!key || seen[key]) continue;
          seen[key] = true;
          finalValues.push(row);
        }
      } else if (lowerName === "codigos_acesso" && originValues.length > 1) {
        const headers = originValues[0].map(h => String(h).trim().toLowerCase());
        const scopeIdx = headers.indexOf("scope");
        const dirIdx = headers.indexOf("diretoria_id");
        const gerIdx = headers.indexOf("gerencia_id");
        const hashIdx = headers.indexOf("codigo_hash");
        const seen = {};
        finalValues = [originValues[0]];
        for (let r = 1; r < originValues.length; r++) {
          const row = originValues[r];
          const sc = scopeIdx !== -1 ? String(row[scopeIdx] || "").trim().toLowerCase() : "";
          const dir = dirIdx !== -1 ? String(row[dirIdx] || "").trim().toLowerCase() : "";
          const ger = gerIdx !== -1 ? String(row[gerIdx] || "").trim().toLowerCase() : "";
          const hash = hashIdx !== -1 ? String(row[hashIdx] || "").trim().toLowerCase() : "";
          const key = sc + "-" + dir + "-" + ger + "-" + hash;
          if (!key || seen[key]) continue;
          seen[key] = true;
          finalValues.push(row);
        }
      }

      // Escreve os dados na aba de destino
      targetSheet.clear();
      const numRows = finalValues.length;
      const numCols = finalValues[0].length;
      targetSheet.getRange(1, 1, numRows, numCols).setValues(finalValues);

      report.migratedSheets.push({
        name: sheetName,
        originRows: lastRow,
        migratedRows: numRows,
        deduplicated: lastRow - numRows,
        status: "Sucesso"
      });
    } catch (sheetErr) {
      report.errors.push({ sheet: sheetName, error: sheetErr.message || String(sheetErr) });
    }
  }

  report.finishedAt = new Date().toISOString();
  return report;
}

/**
 * OPÇÃO 2: Executar diretamente na PLANILHA ANTIGA (Enviar para a Nova)
 * Como você já é proprietário/editor da planilha antiga, ela nunca dará erro de leitura!
 * Basta abrir a Planilha Antiga > Extensões > Apps Script > colar esta função e clicar em Executar!
 */
function exportDataFromOldToNewSpreadsheet() {
  const originSs = SpreadsheetApp.getActiveSpreadsheet();
  const targetSs = SpreadsheetApp.openById(SPREADSHEET_ID);
  
  const originSheets = originSs.getSheets();
  const report = {
    startedAt: new Date().toISOString(),
    originSpreadsheet: originSs.getName(),
    targetSpreadsheet: targetSs.getName(),
    migratedSheets: []
  };

  for (let i = 0; i < originSheets.length; i++) {
    const originSheet = originSheets[i];
    const sheetName = originSheet.getName();
    const lastRow = originSheet.getLastRow();
    const lastCol = originSheet.getLastColumn();

    if (lastRow <= 0 || lastCol <= 0) continue;

    const values = originSheet.getRange(1, 1, lastRow, lastCol).getValues();
    let targetSheet = targetSs.getSheetByName(sheetName);
    if (!targetSheet) {
      targetSheet = targetSs.insertSheet(sheetName);
    }
    targetSheet.clear();
    targetSheet.getRange(1, 1, values.length, values[0].length).setValues(values);
    report.migratedSheets.push({ name: sheetName, rows: values.length, status: "OK" });
  }

  report.finishedAt = new Date().toISOString();
  return report;
}

// ================= INICIALIZAÇÃO / CARGA ESTRUTURAL =================

function initSpreadsheet() {
  const ss = getSs();

  // 1. DIRETORIAS
  const sDir = getOrCreateSheet(SHEETS.DIRETORIAS);
  if (sDir.getLastRow() <= 1) {
    const headers = ["id", "sigla", "nome", "descricao", "ativa"];
    const rows = [
      ["36180ff2-6ce5-435c-8da4-c282315a9283", "DG", "Diretoria de Gestão Administrativa Financeira e de Pessoas", "Gestão administrativa, financeira e de pessoas", true],
      ["684972d4-a9ef-4f8e-b849-4576e5c0d8c9", "DC", "Diretoria de Comercialização e Relacionamento com Cliente", "Comercialização, faturamento e relacionamento com cliente", true],
      ["cbe634cd-7c90-400e-babe-b51402d57a50", "PR", "Diretoria da Presidência", "Presidência e planejamento estratégico", true],
      ["56768808-d2ef-4ee8-80e9-743e98898a95", "DE", "Diretoria de Engenharia e Meio Ambiente", "Engenharia, projetos e meio ambiente", true],
      ["842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "DO", "Diretoria de Operação e Manutenção", "Operação e manutenção dos sistemas", true]
    ];
    sDir.clear();
    sDir.getRange(1, 1, 1, headers.length).setValues([headers]);
    sDir.getRange(2, 1, rows.length, headers.length).setValues(rows);
  } else {
    deduplicateSheetByKey(SHEETS.DIRETORIAS, "sigla");
  }

  // 2. GERÊNCIAS
  const sGer = getOrCreateSheet(SHEETS.GERENCIAS);
  if (sGer.getLastRow() <= 1) {
    const headers = ["id", "diretoria_id", "sigla", "nome", "ativa"];
    const gerencias = [
      // DC
      ["ger-ccrr", "684972d4-a9ef-4f8e-b849-4576e5c0d8c9", "CCRR", "Gerência de Relacionamento com Cliente", true],
      ["ger-ccrf", "684972d4-a9ef-4f8e-b849-4576e5c0d8c9", "CCRF", "Gerência de Faturamento e Arrecadação", true],
      ["ger-ccrc", "684972d4-a9ef-4f8e-b849-4576e5c0d8c9", "CCRC", "Gerência de Operações Comerciais", true],
      // DE
      ["ger-epro", "56768808-d2ef-4ee8-80e9-743e98898a95", "EPRO", "Gerência de Projetos", true],
      ["ger-eobr", "56768808-d2ef-4ee8-80e9-743e98898a95", "EOBR", "Gerência de Obras", true],
      ["ger-emar", "56768808-d2ef-4ee8-80e9-743e98898a95", "EMAR", "Gerência de Meio Ambiente e Recursos Hídricos", true],
      ["ger-epre", "56768808-d2ef-4ee8-80e9-743e98898a95", "EPRE", "Gerência de Projetos e Obras Especiais", true],
      // DG
      ["ger-gcfi", "36180ff2-6ce5-435c-8da4-c282315a9283", "GCFI", "Gerência Contábil e Financeira", true],
      ["ger-gsad", "36180ff2-6ce5-435c-8da4-c282315a9283", "GSAD", "Gerência de Suporte Administrativo", true],
      ["ger-gpce", "36180ff2-6ce5-435c-8da4-c282315a9283", "GPCE", "Gerência de Planejamento e Controle Econômico", true],
      ["ger-gpes", "36180ff2-6ce5-435c-8da4-c282315a9283", "GPES", "Gerência de Gestão de Pessoas", true],
      ["ger-glog", "36180ff2-6ce5-435c-8da4-c282315a9283", "GLOG", "Gerência de Logística e Patrimônio", true],
      // DO
      ["ger-oope", "842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "OOPE", "Gerência de Operações", true],
      ["ger-oman", "842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "OMAN", "Gerência de Manutenção", true],
      ["ger-oeng", "842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "OENG", "Gerência de Engenharia Operacional", true],
      ["ger-oqua", "842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "OQUA", "Gerência de Controle de Qualidade", true],
      // PR
      ["ger-utin", "cbe634cd-7c90-400e-babe-b51402d57a50", "UTIN", "Gerência de Tecnologia da Informação", true],
      ["ger-uep", "cbe634cd-7c90-400e-babe-b51402d57a50", "UEP", "Unidade Especial de Planejamento e Inovação", true],
      ["ger-audit", "cbe634cd-7c90-400e-babe-b51402d57a50", "AUDIT", "Auditoria Interna", true],
      ["ger-pro", "cbe634cd-7c90-400e-babe-b51402d57a50", "PRO", "Ouvidoria", true],
      ["ger-ascom", "cbe634cd-7c90-400e-babe-b51402d57a50", "ASCOM", "Assessoria de Comunicação", true],
      ["ger-prj", "cbe634cd-7c90-400e-babe-b51402d57a50", "PRJ", "Procuradoria Jurídica", true],
      ["ger-prl", "cbe634cd-7c90-400e-babe-b51402d57a50", "PRL", "Central de Licitação", true]
    ];
    sGer.clear();
    sGer.getRange(1, 1, 1, headers.length).setValues([headers]);
    sGer.getRange(2, 1, gerencias.length, headers.length).setValues(gerencias);
  } else {
    deduplicateSheetByKey(SHEETS.GERENCIAS, ["diretoria_id", "sigla"]);
  }

  // 3. PERÍODOS
  const sPer = getOrCreateSheet(SHEETS.PERIODOS);
  if (sPer.getLastRow() <= 1) {
    const headers = ["id", "nome", "inicio", "fim", "ativo", "created_at"];
    const rows = [
      ["1d7edd8a-f895-4835-8139-8e53dbbf73b7", "PAC 2027 - Preenchimento Plano Anual", "2026-02-17", "2026-09-30", true, new Date().toISOString()]
    ];
    sPer.clear();
    sPer.getRange(1, 1, 1, headers.length).setValues([headers]);
    sPer.getRange(2, 1, rows.length, headers.length).setValues(rows);
  } else {
    deduplicateSheetByKey(SHEETS.PERIODOS, "id");
  }

  // 4. CÓDIGOS DE ACESSO
  const sCod = getOrCreateSheet(SHEETS.CODIGOS_ACESSO);
  if (sCod.getLastRow() <= 1) {
    const headers = ["id", "diretoria_id", "gerencia_id", "scope", "codigo_hash", "ativo", "expira_em"];
    const codes = [
      ["cod-admin", "", "", "admin", sha256("admin123"), true, ""],
      ["cod-compras", "", "", "compras", sha256("compras123"), true, ""],
      // Diretorias
      ["cod-dg", "36180ff2-6ce5-435c-8da4-c282315a9283", "", "diretoria", sha256("dg1234"), true, ""],
      ["cod-dc", "684972d4-a9ef-4f8e-b849-4576e5c0d8c9", "", "diretoria", sha256("dc1234"), true, ""],
      ["cod-pr", "cbe634cd-7c90-400e-babe-b51402d57a50", "", "diretoria", sha256("pr1234"), true, ""],
      ["cod-de", "56768808-d2ef-4ee8-80e9-743e98898a95", "", "diretoria", sha256("de1234"), true, ""],
      ["cod-do", "842c2695-a38b-4ffa-aeb7-0f9d5753fb34", "", "diretoria", sha256("do1234"), true, ""]
    ];

    const gerenciasData = getSheetData(SHEETS.GERENCIAS);
    gerenciasData.forEach(g => {
      const codePlain = String(g.sigla || "").toLowerCase() + "1234";
      codes.push(["cod-" + String(g.sigla || "").toLowerCase(), g.diretoria_id, g.id, "gerencia", sha256(codePlain), true, ""]);
    });

    sCod.clear();
    sCod.getRange(1, 1, 1, headers.length).setValues([headers]);
    sCod.getRange(2, 1, codes.length, headers.length).setValues(codes);
  }

  // 5. SOLICITAÇÕES
  const sSol = getOrCreateSheet(SHEETS.SOLICITACOES);
  if (sSol.getLastRow() <= 0) {
    const headers = ["id", "periodo_id", "diretoria_id", "gerencia_id", "item_id", "codigo", "descricao", "categoria", "unidade", "qtd_estimada", "valor_unitario", "prioridade", "observacao", "status", "justificativa_rejeicao", "created_at", "updated_at"];
    sSol.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 6. SERVIÇOS
  const sSer = getOrCreateSheet(SHEETS.SERVICOS);
  if (sSer.getLastRow() <= 0) {
    const headers = ["id", "periodo_id", "diretoria_id", "gerencia_id", "item", "tipo_contratacao", "unidade_demandante", "objeto", "justificativa", "previsao_inicio", "estimativa_valor", "dotacao_orcamentaria", "grau_prioridade", "vinculacao", "dependencia_descricao", "contrato", "contratada", "status", "observacao", "justificativa_rejeicao", "created_at", "updated_at"];
    sSer.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 7. SERVIÇOS CATÁLOGO
  const sCat = getOrCreateSheet(SHEETS.SERVICOS_CATALOGO);
  if (sCat.getLastRow() <= 0) {
    const headers = ["id", "item", "tipo_contratacao", "objeto", "justificativa", "estimativa_valor", "grau_prioridade", "vinculacao", "dependencia_descricao", "contrato", "contratada", "diretoria_id", "gerencia_id", "created_at"];
    sCat.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 8. ITENS CATÁLOGO (MATERIAIS)
  const sItens = getOrCreateSheet(SHEETS.ITENS_CATALOGO);
  if (sItens.getLastRow() <= 0) {
    const headers = ["id", "codigo", "descricao", "categoria", "unidade", "valor_unitario", "created_at"];
    sItens.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 9. LOGS ATIVIDADES
  const sLog = getOrCreateSheet(SHEETS.LOGS);
  if (sLog.getLastRow() <= 0) {
    const headers = ["id", "matricula", "acao", "tabela_afetada", "registro_id", "detalhes", "deleted_at", "created_at"];
    sLog.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 10. TRILHA FINANCEIRA (LOG ORÇAMENTÁRIO)
  const sOrcLog = getOrCreateSheet(SHEETS.LOGS_ORCAMENTARIOS);
  if (sOrcLog.getLastRow() <= 0) {
    const headers = ["id", "referencia_id", "tipo", "escopo", "valor_anterior", "valor_novo", "motivo", "usuario_matricula", "centro_custo_id", "created_at"];
    sOrcLog.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 11. ADMIN CONFIG
  const sCfg = getOrCreateSheet(SHEETS.ADMIN_CONFIG);
  if (sCfg.getLastRow() <= 0) {
    const headers = ["id", "chave", "valor", "updated_at"];
    sCfg.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  // 12. RESTRIÇÕES DE ATIVIDADES
  const sRest = getOrCreateSheet(SHEETS.RESTRICOES);
  if (sRest.getLastRow() <= 0) {
    const headers = ["id", "periodo_id", "escopo_tipo", "diretoria_id", "gerencia_id", "perfil", "modulo", "atividade", "status", "ativo", "observacao", "criado_por", "created_at", "updated_at"];
    sRest.getRange(1, 1, 1, headers.length).setValues([headers]);
  }

  return { message: "Planilha estruturada e pré-populada com sucesso!" };
}
