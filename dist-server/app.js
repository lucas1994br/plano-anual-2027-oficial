import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { config } from "./config.js";
import { apiRouter } from "./routes/api.js";
export function createApp() {
    const app = express();
    app.use(cors({
        origin: config.corsOrigin === "*" ? true : config.corsOrigin,
        credentials: true,
    }));
    app.use(cookieParser());
    app.use(express.json({ limit: "15mb" }));
    app.use((req, res, next) => {
        const start = Date.now();
        res.on("finish", () => {
            const durationMs = Date.now() - start;
            console.log(`[API Node.js] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${durationMs}ms)`);
        });
        next();
    });
    app.use("/api", apiRouter);
    return app;
}
export const app = createApp();
export default app;
