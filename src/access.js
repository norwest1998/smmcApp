// Who may read, write or delete which sheet: the same rules as Apps Script's checkAccess (roles, role_perms, sheet_rules).
const { DENY_SHEETS } = require("./sheets");

function config(db) {
  const roles = db.prepare("SELECT role, label, rank, active FROM roles").all()
    .map(r => ({ role: String(r.role).trim().toLowerCase(), label: r.label, rank: r.rank, active: !!r.active }));
  const perms = {};
  for (const p of db.prepare("SELECT role, domain, codes FROM role_perms").all())
    (perms[String(p.role).trim().toLowerCase()] ||= {})[String(p.domain).trim().toLowerCase()] = String(p.codes || "").toLowerCase();
  return { roles, perms, rules: db.prepare("SELECT key, deny, read_min, write_min FROM sheet_rules").all() };
}

function codes(cfg, role, domain) {
  const r = cfg.roles.find(x => x.role === role);
  if (!r || !r.active) return "";
  return role === "admin" ? "rwd" : (cfg.perms[role] || {})[domain] || "";
}

function isCommittee(db, email) {
  const e = String(email || "").trim().toLowerCase();
  return db.prepare("SELECT * FROM committee").all().some(r => Object.values(r).some(v => String(v).trim().toLowerCase() === e));
}

/** Throws "Forbidden" unless user.role may do `code` (r, w or d) on domain/sheet. */
function checkAccess(db, user, domain, sheet, code) {
  const cfg = config(db), role = user.role, key = domain + "|" + sheet;
  const rank = m => (cfg.roles.find(x => x.role === m) || {}).rank;
  if (DENY_SHEETS.includes(key)) throw new Error("Forbidden");
  const rule = cfg.rules.find(x => x.key === key);
  if (rule && role !== "admin") {
    const need = m => (!m ? 0 : rank(String(m).toLowerCase()) || 1e9);
    if (rule.deny || (rank(role) || 0) < need(code === "r" ? rule.read_min : rule.write_min)) throw new Error("Forbidden");
  }
  if (!codes(cfg, role, domain).includes(code)) throw new Error("Forbidden: " + domain);
  if (domain === "apps" && role !== "admin" && !isCommittee(db, user.email)) throw new Error("Forbidden: committee members only");
}

/** Writes one audit_log row: who did what to which record. */
function audit(db, user, action, domain, sheet, recordId, detail, before, after, success = "Success") {
  const u = user && user.email && user.email.includes("@") ? user.email : "";
  const label = u ? `${user.name || u} <${u}>` : (user && user.email) || "unknown";
  const text = v => (v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  db.prepare(`INSERT INTO audit_log (hex_code, timestamp, user_name, email, session_id, action, domain, sheet, detail, old_value, new_value, success)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(text(recordId), new Date().toISOString(), label, u, (user && user.sid) || "", action, domain, sheet, text(detail), text(before), text(after), success === true ? "Success" : success);
}

module.exports = { config, codes, checkAccess, audit };
