const config = require("./config");
const { openDb } = require("./db");
const { createApp } = require("./app");

const db = openDb(config.dbPath);
db.prepare("INSERT OR IGNORE INTO routes (action, enabled, phase) VALUES ('ping', 1, 0)").run();

const server = createApp({ db, config }).listen(config.port, "127.0.0.1", () =>
  console.log(`smmcApp listening on http://127.0.0.1:${config.port} (gateway at /gateway)`)
);

// pm2 / NSSM stop: finish requests and close SQLite cleanly so the WAL is checkpointed.
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
}
