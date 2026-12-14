require("dotenv").config();

module.exports = {
  port: Number(process.env.PORT || 3000),
  dbPath: process.env.DB_PATH || "./data/smmc.db",
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean),
  appsScriptUrl: process.env.APPS_SCRIPT_GATEWAY_URL || "",
  tokenSecret: process.env.TOKEN_SECRET || "",
  internalKey: process.env.INTERNAL_KEY || "",
};
