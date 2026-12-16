// User, access-config, log, usage, profile and password-setup actions, ported from dataGateway Auth.js, Register.js and Gateway.js.
const crypto = require("crypto");
const { sheetInfo, rows, out, into, registry, DENY_SHEETS } = require("../sheets");
const { audit } = require("../access");
const { pwdHash } = require("./login");
const { passwordLogin } = require("./login");

const lower = s => String(s || "").trim().toLowerCase();
const fail = e => ({ success: false, error: "Error: " + (e.message || e) });
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const safeText = s => (/^[=+\-@]/.test(String(s)) ? "'" + s : String(s).trim());
const guard = fn => (p, ctx) => { try { return fn(p, ctx); } catch (e) { return fail(e); } };

// ---- access config (roles, permissions, rules, settings) ----
const LOGIN_UNIVERSE = ["google", "code", "password"];
const DEFAULT_SETTINGS = { tokenTtlMin: 60, loginTypes: LOGIN_UNIVERSE.slice(),
  defaultLogin: [{ domain: "gmail.com", types: ["google", "code"] }, { domain: "*", types: ["code"] }] };
const DEFAULT_ROLE_DOMAINS = {
  viewer: { members: "r", documents: "r", calendar: "r", notes: "r", results: "r", tracking: "r", apps: "r", requests: "rw", media: "r", racing: "r" },
  coord: { members: "r", documents: "r", calendar: "r", notes: "r", results: "rw", tracking: "r", apps: "r", requests: "rw", media: "r", racing: "rw" },
  editor: { members: "rw", documents: "rw", calendar: "rw", notes: "rw", results: "rw", tracking: "rw", apps: "rw", requests: "rw", media: "rw", racing: "rw" },
  admin: {},
};
const LOCKED = {
  publicActions: ["login", "requestCode", "verifyCode", "passwordLogin", "aryaResults", "requestRegister", "validateSetup", "completeRegister"],
  adminOnly: ["refreshCache", "resetPassword", "listUsers", "createUser", "updateUser", "addUser", "getAccessConfig", "previewAccessConfig",
    "saveAccessConfig", "listAccessHistory", "getAccessVersion", "getLoginLogs", "getSessionPageViews", "getUsageSummary", "getUsageAnalytics", "registerSchema"],
  anyRole: ["getRegistry", "changePassword", "listFolder", "readFile", "seriesOverview", "registerSeries", "withdrawSeries", "getMyProfile", "updateMyProfile",
    "addMyBoat", "getRoles", "trackPageView", "fbToken", "previewFacebookImage", "processFacebookQueue", "publishMatches", "forward"],
  actionCode: { auditTail: "r", fetch: "r", search: "r", batchFetch: "r", layout: "r", append: "w", update: "w", delete: "d", batchWrite: "w", syncDocs: "w", appendAvgScrReq: "w", genReport: "w" },
  denySheets: DENY_SHEETS,
};

function normAccess(c) {
  const roles = (c.roles || []).map(r => ({ role: lower(r.role), label: String(r.label || r.role).trim().replace(/^[=+\-@]+/, ""),
      rank: Number(r.rank) || 99, active: r.active === true || String(r.active).toUpperCase() === "TRUE" || r.active === 1 }))
    .filter((r, i, a) => r.role && a.findIndex(x => x.role === r.role) === i);
  if (!roles.some(r => r.role === "admin")) roles.push({ role: "admin", label: "Admin", rank: 99, active: true });
  roles.sort((a, b) => (a.role === "admin") - (b.role === "admin") || a.rank - b.rank)
    .forEach((r, i) => { r.rank = i + 1; if (r.role === "admin") r.active = true; });
  const perms = {};
  roles.forEach(r => {
    perms[r.role] = {};
    if (r.role === "admin") return;
    Object.entries((c.perms || {})[r.role] || {}).forEach(([d, s]) => {
      let v = ["r", "w", "d"].filter(x => String(s).includes(x)).join("");
      if (v && v[0] !== "r") v = "r" + v;
      if (v) perms[r.role][String(d).trim().toLowerCase()] = v;
    });
  });
  const rules = (c.rules || []).map(x => ({ key: String(x.key).trim(), deny: x.deny === true || String(x.deny).toUpperCase() === "TRUE" || x.deny === 1,
      readMin: lower(x.readMin), writeMin: lower(x.writeMin) })).filter((x, i, a) => x.key.includes("|") && a.findIndex(y => y.key === x.key) === i);
  const s = c.settings || {}, d = DEFAULT_SETTINGS;
  const lt = a => [...new Set((Array.isArray(a) ? a : String(a || "").split(",")).map(lower).filter(x => LOGIN_UNIVERSE.includes(x)))];
  const settings = {
    tokenTtlMin: Math.min(1440, Math.max(5, parseInt(s.tokenTtlMin) || d.tokenTtlMin)),
    loginTypes: lt(s.loginTypes).length ? lt(s.loginTypes) : d.loginTypes.slice(),
    defaultLogin: (Array.isArray(s.defaultLogin) && s.defaultLogin.length ? s.defaultLogin : d.defaultLogin)
      .map(x => ({ domain: lower(x.domain).replace(/^@/, ""), types: lt(x.types) })).filter(x => x.domain && x.types.length),
  };
  if (!settings.defaultLogin.some(x => x.domain === "*")) settings.defaultLogin.push({ domain: "*", types: ["code"] });
  return { roles, perms, rules, settings };
}

const defaultAccess = () => normAccess({
  roles: Object.keys(DEFAULT_ROLE_DOMAINS).map((r, i) => ({ role: r, label: r[0].toUpperCase() + r.slice(1), rank: i + 1, active: true })),
  perms: DEFAULT_ROLE_DOMAINS, rules: [{ key: "racing|SeriesEntries", deny: false, readMin: "coord", writeMin: "editor" }], settings: DEFAULT_SETTINGS });

/** The live config from the roles, role_perms, sheet_rules and settings tables. src is "defaults" until they hold an admin role. */
function accessConfig(db) {
  const roles = db.prepare("SELECT role, label, rank, active FROM roles").all();
  if (!roles.some(r => lower(r.role) === "admin")) return { ...defaultAccess(), _src: "defaults" };
  const perms = {};
  for (const p of db.prepare("SELECT role, domain, codes FROM role_perms").all()) (perms[lower(p.role)] ||= {})[String(p.domain).trim()] = String(p.codes || "");
  const st = Object.fromEntries(db.prepare("SELECT key, value FROM settings").all().map(r => [r.key, r.value]));
  let dl = null; try { dl = st.defaultLogin ? JSON.parse(st.defaultLogin) : null; } catch (_) {}
  return { ...normAccess({ roles, perms, settings: { tokenTtlMin: st.tokenTtlMin, loginTypes: st.loginTypes, defaultLogin: dl },
    rules: db.prepare("SELECT key, deny, read_min, write_min FROM sheet_rules").all().map(r => ({ key: r.key, deny: r.deny, readMin: r.read_min, writeMin: r.write_min })) }), _src: "sheets" };
}
const clean = c => ({ roles: c.roles, perms: c.perms, rules: c.rules, settings: c.settings });
const validRoles = db => accessConfig(db).roles.filter(r => r.active).map(r => r.role);
const domains = db => { const o = {}; for (const e of registry(db)) { const d = Object.keys(e)[0]; o[d] = Object.keys(e[d].sheets); } return o; };
const userCounts = db => Object.fromEntries(db.prepare("SELECT lower(trim(role)) r, count(*) n FROM users GROUP BY 1").all().map(x => [x.r, x.n]));

function validateAccess(db, draft) {
  const n = normAccess(draft), dom = domains(db), keys = n.roles.map(r => r.role);
  n.roles.forEach(r => {
    if (!/^[a-z][a-z0-9_]{1,19}$/.test(r.role)) throw new Error("Invalid role key: " + r.role + " (a-z, 0-9, _ ; 2-20 chars)");
    if (!r.label) throw new Error("Role needs a label: " + r.role);
  });
  Object.keys(n.perms).forEach(r => Object.keys(n.perms[r]).forEach(d => {
    if (!dom[d]) throw new Error("Unknown domain: " + d);
    if (d === "audit" && /[wd]/.test(n.perms[r][d])) throw new Error("The audit domain is read-only for non-admin roles");
  }));
  n.rules.forEach(x => {
    const [d, s] = x.key.split("|");
    if (!dom[d] || !dom[d].includes(s)) throw new Error("Unknown sheet: " + x.key);
    [x.readMin, x.writeMin].forEach(m => { if (m && !keys.includes(m)) throw new Error("Unknown role in rule " + x.key + ": " + m); });
  });
  const counts = userCounts(db), gone = accessConfig(db).roles.map(r => r.role).filter(r => !keys.includes(r) && counts[r]);
  if (gone.length) throw new Error("Can't delete role(s) that still have users: " + gone.join(", "));
  return n;
}

function flat(c) {
  const o = {};
  c.roles.forEach(r => o["role " + r.role] = r.label + ", rank " + r.rank + (r.active ? "" : ", disabled"));
  Object.keys(c.perms).forEach(r => Object.keys(c.perms[r]).forEach(d => o["perm " + r + " / " + d] = c.perms[r][d]));
  c.rules.forEach(x => o["rule " + x.key] = x.deny ? "deny" : "read>=" + (x.readMin || "any") + " write>=" + (x.writeMin || "any"));
  o["setting tokenTtlMin"] = String(c.settings.tokenTtlMin);
  o["setting loginTypes"] = c.settings.loginTypes.join(",");
  c.settings.defaultLogin.forEach(x => o["setting defaultLogin " + x.domain] = x.types.join(","));
  return o;
}
function diff(a, b) {
  const x = flat(a), y = flat(b), v = k => (k === undefined ? "(none)" : k);
  return [...new Set(Object.keys(x).concat(Object.keys(y)))].sort().filter(k => x[k] !== y[k]).map(k => k + ": " + v(x[k]) + " -> " + v(y[k]));
}
const lastVersion = db => (db.prepare("SELECT max(version) v FROM access_history").get().v) || 0;
const parseDraft = c => (typeof c === "string" ? JSON.parse(c) : c);

function addHistory(db, user, ver, summary, cfg) {
  db.prepare("INSERT INTO access_history (version, timestamp, user_email, summary, snapshot) VALUES (?, ?, ?, ?, ?)")
    .run(ver, new Date().toISOString(), user.email, String(summary).slice(0, 1000), JSON.stringify(clean(cfg)));
  db.prepare("DELETE FROM access_history WHERE _id NOT IN (SELECT _id FROM access_history ORDER BY _id DESC LIMIT 50)").run();
}

const getAccessConfig = guard((p, { db }) => {
  const c = accessConfig(db), cfg = JSON.parse(JSON.stringify(clean(c))), dom = domains(db);
  Object.values(cfg.perms).forEach(pp => Object.keys(pp).forEach(d => { if (!dom[d]) delete pp[d]; }));
  return { success: true, config: cfg, source: c._src, version: lastVersion(db), domains: dom, userCounts: userCounts(db), loginUniverse: LOGIN_UNIVERSE, locked: LOCKED };
});

const previewAccessConfig = guard((p, { db }) => {
  const cur = accessConfig(db), d = diff(cur, validateAccess(db, parseDraft(p.config)));
  return { success: true, diff: d.length || cur._src === "sheets" ? d : ["Create the config tables from the built-in defaults"] };
});

const saveAccessConfig = guard((p, { db, user }) => db.transaction(() => {
  const cur = accessConfig(db), n = validateAccess(db, parseDraft(p.config)), d = diff(cur, n);
  if (!d.length && cur._src === "sheets") return { success: true, version: lastVersion(db), changes: 0 };
  let ver = lastVersion(db);
  if (!ver) addHistory(db, user, (ver = 1), "Initial snapshot (before first save)", cur);
  db.prepare("DELETE FROM roles").run(); db.prepare("DELETE FROM role_perms").run(); db.prepare("DELETE FROM sheet_rules").run();
  for (const r of n.roles) db.prepare("INSERT INTO roles (role, label, rank, active) VALUES (?, ?, ?, ?)").run(r.role, r.label, r.rank, r.active ? 1 : 0);
  for (const r of Object.keys(n.perms)) for (const dm of Object.keys(n.perms[r])) db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES (?, ?, ?)").run(r, dm, n.perms[r][dm]);
  for (const x of n.rules) db.prepare("INSERT INTO sheet_rules (key, deny, read_min, write_min) VALUES (?, ?, ?, ?)").run(x.key, x.deny ? 1 : 0, x.readMin, x.writeMin);
  const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  put.run("tokenTtlMin", String(n.settings.tokenTtlMin)); put.run("loginTypes", n.settings.loginTypes.join(",")); put.run("defaultLogin", JSON.stringify(n.settings.defaultLogin));
  addHistory(db, user, ++ver, (d.length || "Initial") + " change(s): " + d.join("; "), n);
  audit(db, user, "update", "audit", "Access", "v" + ver, "Access config", "", d.join("; ").slice(0, 3000));
  return { success: true, version: ver, changes: d.length };
})());

const listAccessHistory = guard((p, { db }) => ({ success: true,
  values: db.prepare("SELECT version, timestamp, user_email, summary FROM access_history ORDER BY _id DESC").all()
    .map(r => ({ Version: r.version, Timestamp: r.timestamp, User: r.user_email, Summary: r.summary })) }));

const getAccessVersion = guard((p, { db }) => {
  if (p.version === "defaults") return { success: true, config: clean(defaultAccess()) };
  const r = db.prepare("SELECT snapshot FROM access_history WHERE version = ? ORDER BY _id DESC").get(Number(p.version));
  if (!r) throw new Error("Version not found");
  return { success: true, config: clean(normAccess(JSON.parse(r.snapshot))) };
});

const getRoles = (p, { db }) => { const c = accessConfig(db); return { success: true, roles: c.roles, defaultLogin: c.settings.defaultLogin }; };

// ---- users ----
const defaultLoginType = (db, email) => {
  const m = accessConfig(db).settings.defaultLogin, d = lower(email).split("@")[1] || "";
  return (m.find(x => x.domain === d) || m.find(x => x.domain === "*")).types.join(",");
};
function normLoginType(db, lt) {
  const parts = [...new Set(String(lt || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean))];
  if (!parts.length || parts.some(x => !accessConfig(db).settings.loginTypes.includes(x))) throw new Error("Invalid login type");
  return parts.join(",");
}
const userRow = (db, email) => db.prepare("SELECT * FROM users WHERE lower(trim(email)) = ?").get(lower(email));

const listUsers = guard((p, { db }) => {
  const last = Object.fromEntries(db.prepare("SELECT lower(email) e, max(timestamp) t FROM login_log WHERE upper(status) = 'SUCCESS' GROUP BY 1").all().map(r => [r.e, r.t]));
  const act = {};
  for (const r of db.prepare("SELECT email, timestamp, page FROM page_views ORDER BY timestamp").all()) act[lower(r.email)] = { at: r.timestamp, page: r.page };
  const later = (a, b) => (!a ? b || "" : !b ? a : new Date(b) > new Date(a) ? b : a);
  return { success: true, values: db.prepare("SELECT * FROM users WHERE trim(email) <> '' ORDER BY rowid").all().map(u => {
    const e = lower(u.email);
    return { Email: String(u.email).trim(), Name: u.name ?? "", Role: lower(u.role), Active: u.active === 1, LoginType: String(u.login_type || ""),
      HasPassword: !!u.pwd_hash, MustChange: u.must_change === 1, LockedUntil: String(u.locked_until || ""),
      LastLoginAt: later(u.last_login_at, last[e]), LastActiveAt: (act[e] || {}).at || "", LastPage: (act[e] || {}).page || "" };
  }) };
});

const addUser = guard((p, { db, user }) => {
  const email = lower(p.email);
  if (!EMAIL.test(email)) throw new Error("Invalid email");
  const role = lower(p.action === "addUser" ? "" : p.role) || "viewer";
  if (!validRoles(db).includes(role)) throw new Error("Invalid role");
  if (userRow(db, email)) throw new Error("User already exists");
  const lt = p.action !== "addUser" && p.loginType ? normLoginType(db, p.loginType) : defaultLoginType(db, email);
  db.prepare("INSERT INTO users (email, role, name, active, login_type, must_change) VALUES (?, ?, ?, 1, ?, 0)").run(email, role, safeText(p.name || ""), lt);
  audit(db, user, "append", "audit", "Users", email, "", "", { Email: email, Role: role, LoginType: lt });
  return { success: true, email, role, loginType: lt };
});

const updateUser = guard((p, { db, user }) => {
  const email = lower(p.email), row = userRow(db, email);
  if (!row) throw new Error("Unknown user");
  const self = email === lower(user.email), set = {}, col = { Role: "role", LoginType: "login_type", Email: "email", LockedUntil: "locked_until" };
  if (p.role) {
    const r = lower(p.role);
    if (!validRoles(db).includes(r)) throw new Error("Invalid role");
    if (self && r !== lower(row.role)) throw new Error("You can't change your own role");
    set.Role = r;
  }
  if (p.loginType) set.LoginType = normLoginType(db, p.loginType);
  if (p.newEmail) {
    const ne = lower(p.newEmail);
    if (!EMAIL.test(ne)) throw new Error("Invalid email");
    if (self) throw new Error("You can't change your own email");
    if (ne !== email && userRow(db, ne)) throw new Error("Email already in use");
    set.Email = ne;
  }
  if (p.clearLock === true || p.clearLock === "true") {
    set.LockedUntil = null;
    db.prepare("DELETE FROM throttle WHERE key IN (?, ?)").run("pw_fail:" + email, "otp_rl:" + email);
  }
  let n = 0, cur = row.email;
  for (const [k, v] of Object.entries(set)) {
    const before = String(row[col[k]] ?? "");
    if (String(v ?? "") !== before) { audit(db, user, "update", "audit", "Users", email, k, before, v ?? ""); n++; }
    db.prepare(`UPDATE users SET ${col[k]} = ? WHERE email = ?`).run(v, cur);
    if (k === "Email") cur = v;
  }
  return { success: true, updated: n };
});

const resetPassword = guard(async (p, { db, config, mail }) => {
  const row = userRow(db, p.email);
  if (!row) throw new Error("Unknown user");
  const temp = crypto.randomUUID().replace(/-/g, "").slice(0, 10), salt = crypto.randomUUID();
  db.prepare("UPDATE users SET login_type = 'password', salt = ?, pwd_hash = ?, must_change = 1 WHERE email = ?").run(salt, pwdHash(temp, salt, config.tokenSecret), row.email);
  await mail(row.email, "SMMC temporary password", "Your temporary password is: " + temp + "\nYou must change it when you first sign in.");
  return { success: true };
});

// ---- logs and usage ----
const logRows = (db, table, sheet, where, args, limit) => {
  const info = sheetInfo(db, "audit", sheet);
  return db.prepare(`SELECT * FROM ${table} ${where} ORDER BY timestamp DESC, rowid DESC LIMIT ?`).all(...args, limit)
    .map(r => Object.fromEntries(info.cols.map(c => [c.header, out(info, c, r[c.column])])));
};
const getLoginLogs = guard((p, { db }) => ({ success: true, values: logRows(db, "login_log", "LoginLog", "", [], Math.max(1, Math.min(Number(p.limit) || 150, 1000))) }));
const getSessionPageViews = guard((p, { db }) => {
  const sid = String(p.sessionId || "").trim(), em = lower(p.email);
  if (!sid && !em) return { success: true, values: [] };
  return { success: true, values: sid ? logRows(db, "page_views", "PageViews", "WHERE trim(session_id) = ?", [sid], 200)
                                      : logRows(db, "page_views", "PageViews", "WHERE lower(trim(email)) = ?", [em], 200) };
});
const getUsageSummary = guard((p, { db }) => {
  const pageCounts = {}, last = {}, all = db.prepare("SELECT email, page, timestamp FROM page_views ORDER BY timestamp, rowid").all();
  for (const r of all) {
    const pg = String(r.page || "index.html").trim();
    pageCounts[pg] = (pageCounts[pg] || 0) + 1;
    if (lower(r.email)) last[lower(r.email)] = { lastActiveAt: r.timestamp, lastPage: pg };
  }
  return { success: true, totalViews: all.length, pageCounts, lastActivityByEmail: last };
});
const getUsageAnalytics = guard((p, { db }) => {
  const d = Math.max(1, Math.min(Number(p.days) || 90, 365)), cutoff = new Date(Date.now() - d * 864e5).toISOString();
  return { success: true, days: d,
    logins: db.prepare("SELECT timestamp, lower(trim(email)) e, method, upper(status) s, session_id FROM login_log WHERE timestamp >= ? AND trim(email) <> '' ORDER BY timestamp").all(cutoff)
      .map(r => [r.timestamp, r.e, r.method || "", r.s, r.session_id || ""]),
    views: db.prepare("SELECT timestamp, lower(trim(email)) e, page, session_id FROM page_views WHERE timestamp >= ? AND trim(email) <> '' ORDER BY timestamp").all(cutoff)
      .map(r => [r.timestamp, r.e, r.page, r.session_id || ""]) };
});

// ---- self-service password setup (login page: "Set or reset your password") ----
const linkHash = (setup, secret) => crypto.createHash("sha256").update(String(setup) + secret).digest("base64");
const setupRecord = (db, setup, secret) => setup && db.prepare("SELECT email, next FROM setup_links WHERE link_hash = ? AND expires_at > ?").get(linkHash(setup, secret), Date.now());
const activeUserRow = (db, email) => db.prepare("SELECT * FROM users WHERE lower(trim(email)) = ? AND active = 1").get(lower(email));

const requestRegister = Object.assign(async (p, { db, config, mail }) => {
  const email = lower(p.email);
  if (!email) return { success: true };
  const key = "reg_rl:" + email;
  if (db.prepare("SELECT 1 FROM throttle WHERE key = ? AND expires_at > ?").get(key, Date.now())) return { success: true };   // one link a minute
  db.prepare("INSERT INTO throttle (key, count, expires_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = 1, expires_at = excluded.expires_at").run(key, Date.now() + 60000);
  if (!activeUserRow(db, email)) return { success: true };   // never reveals who is registered
  const setup = crypto.randomUUID().replace(/-/g, "") + crypto.randomUUID().replace(/-/g, ""), next = String(p.next || "");
  db.prepare("INSERT INTO setup_links (link_hash, email, next, expires_at) VALUES (?, ?, ?, ?)").run(linkHash(setup, config.tokenSecret), email, next, Date.now() + 1800000);
  const base = config.loginUrl || `http://localhost:${config.port || 3000}/Home/login.html`;
  await mail(email, "Set your SMMC password", "Use this link to set your SMMC password. It expires in 30 minutes.\n\n" + base + "?setup=" + setup +
    (next ? "&next=" + encodeURIComponent(next) : "") + "\n\nIf you did not ask for this, you can ignore this email.");
  return { success: true };
}, { public: true });

const validateSetup = Object.assign((p, { db, config }) => {
  const r = setupRecord(db, p.setup, config.tokenSecret);
  return r && activeUserRow(db, r.email) ? { success: true, email: r.email } : { error: "This link has expired. Request a new one." };
}, { public: true });

const completeRegister = Object.assign(async (p, ctx) => {
  const { db, config } = ctx, expired = { error: "This link has expired. Request a new one." };
  const r = setupRecord(db, p.setup, config.tokenSecret);
  if (!r) return expired;
  const pw = String(p.newPassword || "");
  if (pw.length < 10) return fail(new Error("Password must be at least 10 characters."));
  const row = activeUserRow(db, r.email);
  if (!row) return expired;
  db.prepare("DELETE FROM setup_links WHERE link_hash = ?").run(linkHash(p.setup, config.tokenSecret));   // one use only
  const types = String(row.login_type || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!types.includes("password")) types.push("password");
  const salt = crypto.randomUUID();
  db.prepare("UPDATE users SET login_type = ?, salt = ?, pwd_hash = ?, must_change = 0 WHERE email = ?").run(types.join(","), salt, pwdHash(pw, salt, config.tokenSecret), row.email);
  const s = passwordLogin({ userId: r.email, password: pw }, ctx);
  return s && s.success ? { ...s, next: r.next } : expired;
}, { public: true });

// ---- "My details": a member edits their own record and boats ----
const MP_SELF = ["Phone", "Address Line", "Suburb", "PCode", "Emergency Contact Name", "Emergency Contact Number", "WhatsApp"];
const MP_BOAT = ["Class", "SailNo", "Model", "HRN", "Hull Colour", "GH", "Active"], MP_BOAT_BOOL = ["GH", "Active"];
const nz = s => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const mpClean = v => safeText(String(v ?? "").slice(0, 200));
const truthy = v => v === true || v === "true" || v === "TRUE";
const mpAudit = (db, user, action, sheet, id, field, before, after, ok) =>
  audit(db, user, action, "members", sheet, id, "My Details" + (field ? ": " + field : ""), before, after, ok || "Success");

function myMember(db, email) {
  const info = sheetInfo(db, "members", "Members"), emailCol = info.cols.find(c => nz(c.header) === "email");
  const rec = db.prepare(`SELECT rowid AS _r, * FROM members WHERE lower(trim("${emailCol.column}")) = ?`).get(lower(email));
  if (!rec) throw new Error("No member record matches " + email);
  const get = h => { const c = info.cols.find(x => nz(x.header) === nz(h)); return c ? out(info, c, rec[c.column]) : ""; };
  return { info, rec, get, name: String(get("MemberName") || "").trim() };
}
const boatsOf = (db, name) => {
  const info = sheetInfo(db, "members", "ClassMembers"), mc = info.cols.find(c => c.header === "Member");
  const recs = db.prepare(`SELECT rowid AS _r, * FROM class_members WHERE lower(trim("${mc.column}")) = ? ORDER BY rowid`).all(nz(name));
  return { info, recs, objs: recs.map(r => Object.fromEntries(info.cols.map(c => [c.header, out(info, c, r[c.column])]))) };
};
const classNames = db => rows(db, sheetInfo(db, "members", "Classes")).map(c => String(c.ClassName).trim()).filter(Boolean);

const getMyProfile = guard((p, { db, user }) => {
  const m = myMember(db, user.email), member = { MemberName: m.name, email: user.email, Membershiptype: m.get("Membership"), "Paid up": m.get("Paid up") };
  MP_SELF.forEach(k => member[k] = m.get(k));
  return { success: true, member, boats: boatsOf(db, m.name).objs, classes: classNames(db) };
});

const addMyBoat = guard((p, { db, user }) => {
  const m = myMember(db, user.email), b = p.boat || {}, cls = mpClean(b.Class), sail = mpClean(b.SailNo);
  if (!cls && !sail) throw new Error("Select a Class or provide a Sail Number.");
  const ct = rows(db, sheetInfo(db, "members", "Classes")).find(c => String(c.ClassName).trim() === cls);
  const rec = { BoatID: crypto.randomUUID().replace(/-/g, "").slice(0, 8), Active: true, Member: m.name, Class: cls, SailNo: sail, Model: mpClean(b.Model),
    HRN: mpClean(b.HRN), "Hull Colour": mpClean(b["Hull Colour"]), GH: truthy(b.GH), ClassId: ct ? ct.ClassID : "" };
  const info = sheetInfo(db, "members", "ClassMembers");
  db.prepare(`INSERT INTO class_members (${info.cols.map(c => `"${c.column}"`).join(", ")}) VALUES (${info.cols.map(() => "?").join(", ")})`).run(...info.cols.map(c => into(info, c, rec[c.header])));
  mpAudit(db, user, "append", "ClassMembers", rec.BoatID, "Boat added", "", rec);
  return { success: true, boats: boatsOf(db, m.name).objs };
});

const updateMyProfile = guard((p, { db, user }) => db.transaction(() => {
  const m = myMember(db, user.email), f = p.fields || {}, id = m.get("ID") || user.email;
  let n = 0;
  for (const k of MP_SELF) {
    const c = m.info.cols.find(x => nz(x.header) === nz(k));
    if (!(k in f) || !c) continue;
    const val = k === "WhatsApp" ? truthy(f[k]) : mpClean(f[k]), was = out(m.info, c, m.rec[c.column]);
    if (String(was).trim() !== String(typeof val === "boolean" ? (val ? "TRUE" : "FALSE") : val).trim()) {
      db.prepare(`UPDATE members SET "${c.column}" = ? WHERE rowid = ?`).run(into(m.info, c, val), m.rec._r);
      mpAudit(db, user, "update", "Members", id, k, was, val); n++;
    }
  }
  const b = boatsOf(db, m.name);
  for (const u of p.boats || []) {
    const i = b.objs.findIndex(o => String(o.BoatID).trim() === String(u.BoatID).trim());   // only this member's own boats
    if (i < 0) continue;
    for (const k of MP_BOAT) {
      const c = b.info.cols.find(x => nz(x.header) === nz(k));
      if (!(k in u) || !c) continue;
      const val = MP_BOAT_BOOL.includes(k) ? truthy(u[k]) : mpClean(u[k]), was = b.objs[i][k];
      if (String(was).trim() !== String(typeof val === "boolean" ? (val ? "TRUE" : "FALSE") : val).trim()) {
        db.prepare(`UPDATE class_members SET "${c.column}" = ? WHERE rowid = ?`).run(into(b.info, c, val), b.recs[i]._r);
        mpAudit(db, user, "update", "ClassMembers", u.BoatID, k, was, val); n++;
      }
    }
  }
  return { success: true, updated: n };
})());

const admin = { listUsers, createUser: addUser, addUser, updateUser, resetPassword, getAccessConfig, previewAccessConfig, saveAccessConfig,
  listAccessHistory, getAccessVersion, getLoginLogs, getSessionPageViews, getUsageSummary, getUsageAnalytics };
for (const [name, h] of Object.entries(admin)) h.admin = true;
for (const n of ["createUser", "addUser"]) { const f = admin[n]; admin[n] = Object.assign((p, c) => f({ ...p, action: n }, c), { admin: true }); }

module.exports = { ...admin, getRoles, requestRegister, validateSetup, completeRegister, getMyProfile, updateMyProfile, addMyBoat };
Object.defineProperty(module.exports, "accessConfig", { value: accessConfig, enumerable: false });   // not a gateway action
