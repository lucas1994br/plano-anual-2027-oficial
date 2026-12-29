import "dotenv/config";
const DEFAULT_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzDfO2wQoN-i7u1NlR_k5IK64WwlthyY0JgebAq3fH0Q56fLjcTXDic1iMUTTmKvl4/exec";
const DEFAULT_SPREADSHEET_ID = "1iAMhiwnwkKDznVYGjCxr-9lzHTiMMDQzmGUdoPUJfnc";
const DEFAULT_SPREADSHEET_GID = "604009512";
export const config = {
    port: Number(process.env.PORT) || 3001,
    nodeEnv: process.env.NODE_ENV || "development",
    corsOrigin: process.env.CORS_ORIGIN || "*",
    jwtSecret: process.env.JWT_SECRET || "plano-anual-2027-secret-key-configure-in-env",
    googleScriptUrl: (process.env.GOOGLE_SCRIPT_URL ||
        process.env.VITE_GOOGLE_SCRIPT_URL ||
        DEFAULT_SCRIPT_URL).trim(),
    googleSpreadsheetId: (process.env.GOOGLE_SPREADSHEET_ID ||
        process.env.VITE_GOOGLE_SPREADSHEET_ID ||
        DEFAULT_SPREADSHEET_ID).trim(),
    googleSpreadsheetGid: (process.env.GOOGLE_SPREADSHEET_GID ||
        process.env.VITE_GOOGLE_SPREADSHEET_GID ||
        DEFAULT_SPREADSHEET_GID).trim(),
    googleServiceAccountEmail: (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || "").trim(),
    googlePrivateKey: (process.env.GOOGLE_PRIVATE_KEY || "")
        .replace(/\\n/g, "\n")
        .trim(),
    cacheTtlMs: Number(process.env.SHEETS_CACHE_TTL_MS) || 15_000,
};
