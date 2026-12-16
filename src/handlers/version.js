// admin.html "What's new" card: app and engine versions plus the changelog. Editors and above.
const fs = require("fs"), path = require("path");

const root = path.join(__dirname, "..", "..");
const started = new Date().toISOString();

/** CHANGELOG.md to [{ version, changes: [text] }], newest first as written. */
function parseChangelog(text) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const h = line.match(/^##\s+(\S+)(?:\s+\((.+?)\))?\s*$/);
    if (h) { out.push({ version: h[1], date: h[2] || "", changes: [] }); continue; }
    const b = line.match(/^\s*-\s+(.*\S)\s*$/);
    if (b && out.length) out[out.length - 1].changes.push(b[1].replace(/`/g, ""));
  }
  return out;
}

function getVersionInfo(_p, { db, user }) {
  try {
    const rank = r => (db.prepare("SELECT rank FROM roles WHERE lower(role) = ? AND active = 1").get(String(r || "").trim().toLowerCase()) || {}).rank ?? -1;
    if (rank(user && user.role) < rank("editor")) return { success: false, error: "Forbidden" };
    const read = f => { try { return fs.readFileSync(path.join(root, f), "utf8"); } catch (_) { return ""; } };
    const engine = (read("src/scoring/engine.js").match(/ENGINE_VERSION\s*=\s*"([^"]+)"/) || [])[1] || "";
    const actions = Object.keys(require("./index")).length;
    return { success: true, version: JSON.parse(read("package.json") || "{}").version || "", engine, actions, node: process.version, started, changelog: parseChangelog(read("CHANGELOG.md")) };
  } catch (e) { return { success: false, error: "Error: " + e.message }; }
}

module.exports = { getVersionInfo, parseChangelog };
