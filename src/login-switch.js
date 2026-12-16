// npm run login -- express | appsscript | status
// Flips the six login actions between Express (SQLite) and Apps Script. Restart not needed.
const { dbPath } = require("./config");
const { openDb } = require("./db");
const ACTIONS = ["passwordLogin", "requestCode", "verifyCode", "login", "changePassword", "trackPageView"];
const mode = (process.argv[2] || "status").toLowerCase();
const db = openDb(dbPath);
if (mode === "express" || mode === "appsscript") {
  const v = mode === "express" ? 1 : 0;
  db.prepare(`UPDATE routes SET enabled = ? WHERE action IN (${ACTIONS.map(() => "?").join(",")})`).run(v, ...ACTIONS);
} else if (mode !== "status") { console.error("Usage: npm run login -- express | appsscript | status"); process.exit(1); }
const rows = db.prepare(`SELECT action, enabled FROM routes WHERE action IN (${ACTIONS.map(() => "?").join(",")})`).all(...ACTIONS);
rows.forEach(r => console.log(r.action.padEnd(16), r.enabled ? "Express" : "Apps Script"));
if (!rows.length) console.log("No login routes yet - run npm start once first.");
