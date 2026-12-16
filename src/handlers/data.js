// Generic sheet actions on SQLite: fetch, search, append, update, delete, batchWrite, batchFetch, getRegistry, auditTail.
const { sheetInfo, rows, out, into, registry } = require("../sheets");
const { config, codes, checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: "Error: " + e.message });
const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();
const norm = s => String(s || "").trim().toLowerCase();

function fromDate(list, field, dateFrom) {            // keeps rows on or after dateFrom; undated rows stay
  return list.filter(r => {
    const m = String(r[field] ?? "").match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
    return !m || `${m[1]}-${m[2]}-${m[3]}` >= String(dateFrom).slice(0, 10);
  });
}

function auditPage(db, user, limit, o = {}) {
  const info = sheetInfo(db, "audit", "AuditLog"), cfg = config(db);
  const rid = String(o.recordId || "").trim(), dom = String(o.domain || "").trim().toLowerCase();
  const from = o.from ? new Date(o.from).getTime() : 0, to = o.to ? new Date(o.to).getTime() + 864e5 - 1 : Infinity;
  const all = db.prepare("SELECT * FROM audit_log ORDER BY timestamp DESC, _id DESC LIMIT 20000").all().filter(r => {
    if (rid && String(r.hex_code).trim() !== rid) return false;
    if (dom && dom !== "all" && String(r.domain).trim().toLowerCase() !== dom) return false;
    const t = new Date(r.timestamp).getTime();
    if (t > to || (from && t < from)) return false;
    return user.role === "admin" || codes(cfg, user.role, String(r.domain || "").trim().toLowerCase()).includes("r");
  });
  const skip = Number(o.offset) || 0, page = all.slice(skip, skip + limit);
  const values = page.reverse().map(r => Object.fromEntries(info.cols.map(c => [c.header, out(info, c, r[c.column])])));
  return { values, next: all.length > skip + limit ? skip + limit : null };
}

const handlers = {
  fetch(p, { db, user }) {
    try {
      if (p.domain === "audit" && p.sheet === "AuditLog" && user.role !== "admin") return { values: auditPage(db, user, 2000).values };
      checkAccess(db, user, p.domain, p.sheet, "r");
      const list = rows(db, sheetInfo(db, p.domain, p.sheet));
      return { values: p.dateFrom ? fromDate(list, p.dateField || "Date", p.dateFrom) : list };
    } catch (e) { return fail(e); }
  },

  display(p, ctx) {                                     // one record by key
    const r = handlers.fetch({ ...p, hexKey: undefined }, ctx);
    if (r.error) return r;
    const k = sheetInfo(ctx.db, p.domain, p.sheet).key;
    return { values: r.values.filter(o => same(o[k.header], p.hexKey)) };
  },

  search(p, { db, user }) {
    try {
      checkAccess(db, user, p.domain, p.sheet, "r");
      const info = sheetInfo(db, p.domain, p.sheet);
      let f = p.filters; if (typeof f === "string") { try { f = JSON.parse(f); } catch (_) {} }
      const want = Object.fromEntries((Array.isArray(f) ? f : []).map(x => [norm(x.key), x.value]));
      const known = Object.fromEntries(info.cols.map(c => [norm(c.header), c.header]));
      return { values: rows(db, info).filter(r => Object.entries(want).every(([k, v]) => known[k] && String(r[known[k]]) === String(v))) };
    } catch (e) { return fail(e); }
  },

  batchFetch(p, { db, user }) {
    if (!p.requests) return { error: "Missing 'requests' parameter" };
    const reqs = typeof p.requests === "string" ? JSON.parse(p.requests) : p.requests;
    const results = {}, errors = {};
    for (const q of reqs) {
      const k = q.domain + "|" + q.sheet;
      try { checkAccess(db, user, q.domain, q.sheet, "r"); results[k] = rows(db, sheetInfo(db, q.domain, q.sheet)); }
      catch (e) { results[k] = []; errors[k] = e.message; }
    }
    return { success: true, results, errors };
  },

  auditTail(p, { db, user }) {
    try {
      if (user.role === "admin") checkAccess(db, user, "audit", "AuditLog", "r");
      return auditPage(db, user, Math.min(Number(p.limit) || 300, 2000),
        { recordId: p.recordId, domain: p.filterDomain, from: p.from, to: p.to, offset: p.offset });
    } catch (e) { return fail(e); }
  },

  append(p, { db, user }) {
    try {
      checkAccess(db, user, p.domain, p.sheet, "w");
      const info = sheetInfo(db, p.domain, p.sheet), data = p.rowData || {};
      const names = Object.fromEntries(info.cols.map(c => [c.header, c]));
      db.prepare(`INSERT INTO "${info.table}" (${info.cols.map(c => `"${c.column}"`).join(", ")}) VALUES (${info.cols.map(() => "?").join(", ")})`)
        .run(...info.cols.map(c => into(info, c, data[c.header])));
      if (p.domain !== "audit") audit(db, user, "append", p.domain, p.sheet, info.key ? data[info.key.header] : "", "", "", data);
      const unmatched = Object.keys(data).filter(k => !names[k]);
      return unmatched.length ? { success: true, warnings: [`Fields with no matching column in "${p.sheet}" were ignored: ${unmatched.join(", ")}`] } : { success: true };
    } catch (e) { return fail(e); }
  },

  update(p, ctx) { return change("update", p, ctx); },
  delete(p, ctx) { return change("delete", p, ctx); },

  batchWrite(p, { db, user }) {
    const ops = typeof p.ops === "string" ? JSON.parse(p.ops) : p.ops;
    if (!Array.isArray(ops) || !ops.length) return { error: "Missing 'ops' parameter" };
    if (ops.length > 50) return { error: "Too many ops (max 50)" };
    const warnings = [];
    let done = 0;
    try {
      db.transaction(() => {
        for (const o of ops) {
          if (!["append", "update", "delete"].includes(o && o.op) || !o.domain || !o.sheet) throw new Error("Invalid op");
          const r = handlers[o.op]({ domain: o.domain, sheet: o.sheet, hexKey: o.hexKey, rowData: o.rowData, updates: o.updates || o.update }, { db, user });
          if (r.error || r.success === false) throw new Error(r.error || "Write failed");
          warnings.push(...(r.warnings || []));
          done++;
        }
      })();
    } catch (e) {   // all or nothing: a failed batch saves none of its ops
      return { success: false, error: `Op ${done + 1} of ${ops.length} failed: ${e.message} (nothing was saved)`, completed: 0 };
    }
    return warnings.length ? { success: true, completed: done, warnings } : { success: true, completed: done };
  },

  getRegistry(p, { db }) { return { success: true, data: registry(db) }; },
  refreshCache() { return { success: true, data: "ok" }; },
  registerSchema() { return { success: true, data: "ok" }; },
};

function change(action, p, { db, user }) {
  try {
    checkAccess(db, user, p.domain, p.sheet, action === "delete" ? "d" : "w");
    const info = sheetInfo(db, p.domain, p.sheet);
    if (!info.key) return { error: "No key configured for this sheet" };
    const where = `trim(CAST("${info.key.column}" AS TEXT)) = ?`, key = String(p.hexKey ?? "").trim();
    const rec = key && db.prepare(`SELECT rowid AS _r, * FROM "${info.table}" WHERE ${where}`).get(key);
    if (!rec) return { error: `Record not found for key: ${p.hexKey}` };
    const before = Object.fromEntries(info.cols.map(c => [c.header, out(info, c, rec[c.column])]));

    if (action === "delete") {
      db.prepare(`DELETE FROM "${info.table}" WHERE rowid = ?`).run(rec._r);
      if (p.domain !== "audit") audit(db, user, "delete", p.domain, p.sheet, p.hexKey, "", before, "");
      return { success: true };
    }
    const updates = p.updates || p.update || {}, set = [], vals = [], unmatched = [];
    let matched = 0;
    for (const [field, value] of Object.entries(updates)) {
      const c = info.cols.find(x => norm(x.header) === norm(field));
      if (!c) { unmatched.push(field); continue; }
      matched++;
      const was = before[c.header], now = into(info, c, value);
      if (!same(was, out(info, c, now))) {
        set.push(`"${c.column}" = ?`); vals.push(now);
        if (p.domain !== "audit") audit(db, user, "update", p.domain, p.sheet, p.hexKey, field, was, value);
      }
    }
    if (set.length) db.prepare(`UPDATE "${info.table}" SET ${set.join(", ")} WHERE rowid = ?`).run(...vals, rec._r);
    else if (Object.keys(updates).length && !matched) return { success: false, error: `No matching columns updated for fields: ${Object.keys(updates).join(", ")}` };
    return unmatched.length
      ? { success: true, updatedCount: set.length, warnings: [`Fields with no matching column in "${p.sheet}" were ignored: ${unmatched.join(", ")}`] }
      : { success: true, updatedCount: set.length };
  } catch (e) { return fail(e); }
}

handlers.refreshCache.admin = handlers.registerSchema.admin = true;
module.exports = handlers;
