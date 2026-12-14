const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

/** Opens the SQLite file in WAL mode and applies any migrations not yet run. */
function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

function migrate(db) {
  db.exec("CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const dir = path.join(__dirname, "..", "migrations");
  const done = new Set(db.prepare("SELECT name FROM _migrations").all().map(r => r.name));
  for (const name of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) {
    if (done.has(name)) continue;
    db.transaction(() => {
      db.exec(fs.readFileSync(path.join(dir, name), "utf8"));
      db.prepare("INSERT INTO _migrations (name, applied_at) VALUES (?, datetime('now'))").run(name);
    })();
  }
}

module.exports = { openDb };
