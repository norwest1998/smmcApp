// Backs up the database (safe while the app is running) to Google Drive.
//   node scripts\backup.js          database only; keeps the newest 30
//   node scripts\backup.js --full   also copies the app folder, including .env and keys
// Set BACKUP_DIR in .env (or the environment) to choose the folder.
const fs = require("fs"), path = require("path"), os = require("os");
const APP = path.join(__dirname, "..");
require("dotenv").config({ path: path.join(APP, ".env") });
const Database = require("better-sqlite3");

const drive = [
  "G:\\My Drive",
  path.join(os.homedir(), "My Drive"),
  path.join(os.homedir(), "Google Drive"),
].find(p => fs.existsSync(p));
const DEST = process.env.BACKUP_DIR || (drive ? path.join(drive, "SMMC backups") : path.join(APP, "..", "backups"));
const DB = path.resolve(APP, process.env.DB_PATH || "data/smmc.db");
const KEEP = 30;

async function main() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  fs.mkdirSync(DEST, { recursive: true });

  const out = path.join(DEST, `smmc-${stamp}.db`);
  const db = new Database(DB, { fileMustExist: true });
  await db.backup(out);
  db.close();

  const copy = new Database(out);
  copy.pragma("journal_mode = DELETE");   // one self-contained file, no -wal/-shm left beside it
  const ok = copy.pragma("integrity_check", { simple: true });
  copy.close();
  if (ok !== "ok") throw new Error("Backup failed its integrity check: " + ok);
  console.log("Database saved: " + out);

  const old = fs.readdirSync(DEST).filter(f => /^smmc-[\dT-]+\.db$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) fs.unlinkSync(path.join(DEST, f));

  if (process.argv.includes("--full")) {
    const folder = path.join(DEST, `smmcApp-${stamp}`);
    const skip = new Set(["node_modules", "data"]);
    fs.cpSync(APP, folder, { recursive: true, filter: src => !skip.has(path.relative(APP, src)) });
    console.log("App folder saved: " + folder);
  }

  if (!process.env.BACKUP_DIR && !drive) console.warn("Google Drive not found, so this is NOT an off-laptop backup. Set BACKUP_DIR in .env.");
}

main().catch(e => { console.error(e.message); process.exit(1); });
