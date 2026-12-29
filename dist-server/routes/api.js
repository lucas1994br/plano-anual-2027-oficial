import { Router } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "../config.js";
import { sheetsRepository } from "../repositories/sheetsRepository.js";
import { createBackup, deleteBackup, listBackups, readBackup, restoreBackup, } from "../services/backupService.js";
export const apiRouter = Router();
const ALLOWED_GET_ACTIONS = new Set([
    "getDiretorias",
    "getGerencias",
    "getFuncionarios",
    "getPeriodos",
    "getSolicitacoes",
    "getSolicitacoesCountByDiretoria",
    "getServicos",
    "getServicosCatalogo",
    "getItensCatalogo",
    "getAdminConfig",
    "getLogsAtividades",
    "getLogsOrcamentarios",
    "getRestricoesAtividades",
    "getSpreadsheetInfo",
    "getDataByGid",
]);
const ALLOWED_POST_ACTIONS = new Set([
    "validateAccessCode",
    "createPeriodo",
    "updatePeriodo",
    "createSolicitacao",
    "updateSolicitacao",
    "deleteSolicitacao",
    "deleteSolicitacoesBulk",
    "updateSolicitacaoStatus",
    "updateSolicitacaoStatusBulk",
    "updateSolicitacoesBulkData",
    "transferirSolicitacoesParaGerenciaBulk",
    "createServico",
    "updateServico",
    "deleteServico",
    "deleteServicosBulk",
    "updateServicoStatusBulk",
    "updateServicosBulkData",
    "transferirServicosParaGerenciaBulk",
    "createServicoCatalogo",
    "updateServicoCatalogo",
    "deleteServicoCatalogo",
    "deleteServicosCatalogoBulk",
    "updateServicosCatalogoBulk",
    "createItemCatalogo",
    "updateItemCatalogo",
    "deleteItemCatalogo",
    "deleteItensCatalogoBulk",
    "updateItensCatalogoBulk",
    "saveAdminConfig",
    "registrarLogAtividade",
    "deleteLogAtividade",
    "deleteLogsAtividadeBulk",
    "restoreLogAtividade",
    "restoreLogsAtividadeBulk",
    "hardDeleteLogsAtividadeBulk",
    "registrarLogOrcamentario",
    "registrarLogsOrcamentariosBulk",
    "deleteLogsOrcamentarioBulk",
    "createRestricaoAtividade",
    "createRestricoesAtividadesBulk",
    "updateRestricaoAtividade",
    "toggleRestricaoAtividade",
    "deleteRestricaoAtividade",
    "deleteRestricoesAtividadesBulk",
    "bulkInsert",
]);
function handleRouteError(res, error) {
    const message = error instanceof Error ? error.message : "Erro interno no servidor";
    res.status(500).json({ success: false, error: message });
}
// Health check
apiRouter.get("/health", (_req, res) => {
    res.json({
        ok: true,
        backend: "nodejs",
        driver: sheetsRepository.getActiveDriver(),
        spreadsheetIdConfigured: Boolean(config.googleSpreadsheetId),
        timestamp: new Date().toISOString(),
    });
});
// Configuração pública não-sensível (link da planilha para botões de visualização)
apiRouter.get("/config/spreadsheet", (_req, res) => {
    res.json({
        success: true,
        data: {
            spreadsheetId: config.googleSpreadsheetId,
            defaultGid: config.googleSpreadsheetGid,
            url: `https://docs.google.com/spreadsheets/d/${config.googleSpreadsheetId}/edit?gid=${config.googleSpreadsheetGid}#gid=${config.googleSpreadsheetGid}`,
        },
    });
});
// Autenticação por código de acesso com cookie HttpOnly + JWT
const validateAccessSchema = z.object({
    code: z.string().min(1, "Código de acesso é obrigatório"),
    scope: z.string().optional(),
    diretoria_id: z.string().optional(),
    gerencia_id: z.string().optional(),
});
apiRouter.post("/auth/login", async (req, res) => {
    try {
        const parsed = validateAccessSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({
                success: false,
                error: parsed.error.issues[0]?.message || "Dados inválidos",
            });
            return;
        }
        const result = await sheetsRepository.postAction("validateAccessCode", parsed.data);
        if (result?.valid) {
            const token = jwt.sign({
                scope: parsed.data.scope || result.tipo || "acesso",
                entidade_id: result.entidade_id ||
                    parsed.data.gerencia_id ||
                    parsed.data.diretoria_id ||
                    null,
            }, config.jwtSecret, { expiresIn: "12h" });
            res.cookie("pa_session", token, {
                httpOnly: true,
                sameSite: "lax",
                secure: config.nodeEnv === "production",
                maxAge: 12 * 60 * 60 * 1000,
            });
        }
        res.json({ success: true, data: result });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.post("/auth/logout", (_req, res) => {
    res.clearCookie("pa_session");
    res.json({ success: true });
});
// Rotas REST por domínio
apiRouter.get("/diretorias", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getDiretorias");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/gerencias", async (req, res) => {
    try {
        const diretoria_id = typeof req.query.diretoria_id === "string"
            ? req.query.diretoria_id
            : undefined;
        const data = await sheetsRepository.getAction("getGerencias", {
            diretoria_id,
        });
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/funcionarios", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getFuncionarios");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/periodos", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getPeriodos");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/solicitacoes", async (req, res) => {
    try {
        const data = await sheetsRepository.getAction("getSolicitacoes", req.query);
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/servicos", async (req, res) => {
    try {
        const data = await sheetsRepository.getAction("getServicos", req.query);
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/catalogo/servicos", async (req, res) => {
    try {
        const gerencia_id = typeof req.query.gerencia_id === "string"
            ? req.query.gerencia_id
            : undefined;
        const data = await sheetsRepository.getAction("getServicosCatalogo", {
            gerencia_id,
        });
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/catalogo/itens", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getItensCatalogo");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/admin/config", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getAdminConfig");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/admin/restricoes", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getRestricoesAtividades");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/logs/atividades", async (req, res) => {
    try {
        const lixeira = req.query.lixeira === "true" ? "true" : "false";
        const data = await sheetsRepository.getAction("getLogsAtividades", {
            lixeira,
        });
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/logs/orcamentarios", async (_req, res) => {
    try {
        const data = await sheetsRepository.getAction("getLogsOrcamentarios");
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
// Endpoints unificados com allowlist para todas as ações do repositório Google Sheets
apiRouter.get("/sheets/:action", async (req, res) => {
    try {
        const action = String(req.params.action || "");
        if (!ALLOWED_GET_ACTIONS.has(action)) {
            res.status(400).json({
                success: false,
                error: `Ação GET não permitida: ${action}`,
            });
            return;
        }
        const params = {};
        for (const [k, v] of Object.entries(req.query)) {
            if (typeof v === "string")
                params[k] = v;
        }
        const data = await sheetsRepository.getAction(action, params);
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.post("/sheets/:action", async (req, res) => {
    try {
        const action = String(req.params.action || "");
        if (!ALLOWED_POST_ACTIONS.has(action)) {
            res.status(400).json({
                success: false,
                error: `Ação POST não permitida: ${action}`,
            });
            return;
        }
        const payload = req.body && typeof req.body === "object" && !Array.isArray(req.body)
            ? req.body
            : {};
        const data = await sheetsRepository.postAction(action, payload);
        res.json({ success: true, data });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
// Sistema de Backup e Restauração (Solicitações e Serviços)
const createBackupSchema = z.object({
    name: z.string().optional(),
    type: z.enum(["factory", "manual", "pre-restore"]).optional(),
    tables: z.array(z.enum(["solicitacoes", "servicos"])).optional(),
});
const restoreBackupSchema = z.object({
    tables: z.array(z.enum(["solicitacoes", "servicos"])).optional(),
});
apiRouter.get("/backups", (_req, res) => {
    try {
        res.json({ success: true, data: listBackups() });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.post("/backups", async (req, res) => {
    try {
        const parsed = createBackupSchema.safeParse(req.body || {});
        if (!parsed.success) {
            res.status(400).json({
                success: false,
                error: parsed.error.issues[0]?.message || "Dados de backup inválidos",
            });
            return;
        }
        const created = await createBackup(parsed.data);
        res.json({ success: true, data: created });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.get("/backups/:id/download", (req, res) => {
    try {
        const snapshot = readBackup(String(req.params.id || ""));
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Content-Disposition", `attachment; filename="${snapshot.id}.json"`);
        res.send(JSON.stringify(snapshot, null, 2));
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.post("/backups/:id/restore", async (req, res) => {
    try {
        const parsed = restoreBackupSchema.safeParse(req.body || {});
        if (!parsed.success) {
            res.status(400).json({
                success: false,
                error: parsed.error.issues[0]?.message || "Dados de restauração inválidos",
            });
            return;
        }
        const result = await restoreBackup(String(req.params.id || ""), parsed.data);
        res.json({ success: true, data: result });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
apiRouter.delete("/backups/:id", (req, res) => {
    try {
        deleteBackup(String(req.params.id || ""));
        res.json({ success: true });
    }
    catch (error) {
        handleRouteError(res, error);
    }
});
