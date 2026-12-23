// Sends the boats of current members to the RYA Portal, after the members themselves, and reads back their registration.
// Uses the same address, key and settings as rya-members.js. The key also needs Boats.
const { audit } = require("./access");
const { call, hashOf, plan: planMembers, tooMany } = require("./rya-members");

const s = v => String(v ?? "").trim(), norm = v => s(v).toLowerCase().replace(/\s+/g, " ");
const isTrue = v => /^(true|yes|active|1)$/i.test(s(v));
const BATCH = 200;
const CODES = ["IOM", "10R", "A", "RM", "DF65", "DF95", "RCL", "SOL", "GEN"];
const NAMES = { "international one metre": "IOM", "one metre": "IOM", "ten rater": "10R", "international ten rater": "10R", "a class": "A", marblehead: "RM", "dragonflite 65": "DF65", "dragon force 65": "DF65", "dragonflite 95": "DF95", "dragon force 95": "DF95", "rc laser": "RCL", soling: "SOL", general: "GEN" };

/** The Portal's class code for a boat's class, given as a code, a name or our own class ID. */
function classCode(db, boat) {
  const own = db.prepare("SELECT class_name FROM classes WHERE lower(trim(class_id)) IN (lower(?), lower(?))").get(s(boat.class), s(boat.class_id));
  for (const v of [boat.class, own && own.class_name, boat.class_id]) {
    const code = CODES.find(c => c.toLowerCase() === norm(v)) || NAMES[norm(v)];
    if (code) return code;
  }
  return null;
}

/** What would be sent now: new and changed boats, those to take off the list, and those a person should look at. */
function plan(db, today) {
  const members = planMembers(db, today), byName = new Map();
  for (const m of members.members) byName.set(norm(m.name), byName.has(norm(m.name)) ? null : m.id);   // null: two members share the name
  for (const c of members.check) if (!byName.has(norm(c.name))) byName.set(norm(c.name), null);      // or the member needs a look first
  const known = new Map(db.prepare("SELECT * FROM rya_boats").all().map(r => [r.boat_id, r])), send = [], check = [], here = new Set();
  let current = 0;
  for (const b of db.prepare("SELECT * FROM class_members ORDER BY rowid").all()) {
    const id = s(b.boat_id), look = why => check.push({ id, name: [b.class, b.sail_no, b.member].map(s).filter(Boolean).join(" "), why });
    if (!isTrue(b.active) || !byName.has(norm(b.member))) continue;   // only the boats of members we send
    if (!id) { look("no boat ID"); continue; }
    const code = classCode(db, b), owner = byName.get(norm(b.member));
    if (!code || !owner) { here.add(id); look(!code ? `class "${s(b.class)}" is not one the Portal knows` : "the owner is not clear: two members share the name, or the member needs a check first"); continue; }   // unclear, so neither sent nor ended
    const hrn = s(b.hrn).toUpperCase().replace(/[^A-Z0-9]/g, ""), sail = s(b.sail_no).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const fits = (label, v, max) => { if (v.length <= max) return v || null; look(`${label} left out: too long`); return null; };
    const row = { ext_id: id, class: code, owner_ext_id: owner, hrn: /\d/.test(hrn) ? fits("hull number", hrn, 20) : null, sail_no: fits("sail number", sail, 12), model: fits("model", s(b.model), 80), colour: fits("colour", s(b.hull_colour), 60), active: true };
    here.add(id); current++;
    const old = known.get(id);
    if (!old || old.hash !== hashOf(row)) send.push(row);
  }
  const live = [...known.values()].filter(k => k.status && k.status !== "ended"), end = live.filter(k => !here.has(k.boat_id)).map(k => ({ ext_id: k.boat_id, deleted: true }));
  return { send, end, check, current, tooMany: tooMany(end.length, live.length) };
}

/** Sends the changes, then reads the registrations. Returns { sent, ended, refused, held, check }. */
async function sync(ctx, opts = {}) {
  const { db } = ctx, p = plan(db, opts.today), held = p.tooMany && !opts.allowMany ? p.end.length : 0;
  const rows = [...p.send, ...(held ? [] : p.end)], out = { sent: 0, ended: 0, refused: [], held, check: p.check };
  const save = db.prepare(`INSERT INTO rya_boats (boat_id, hash, status, owner_status, sail_no, note, sent_at) VALUES (@id, @hash, @status, @owner, @sail, @note, @at)
    ON CONFLICT (boat_id) DO UPDATE SET hash = excluded.hash, status = coalesce(excluded.status, status), owner_status = coalesce(excluded.owner_status, owner_status), sail_no = coalesce(excluded.sail_no, sail_no), note = excluded.note, sent_at = excluded.sent_at`);
  const log = error => audit(db, { email: "system (RYA)" }, "ryaBoats", "members", "ClassMembers", "", "RYA Portal", "",
    `${out.sent} sent, ${out.ended} ended, ${out.refused.length} refused${held ? `, ${held} not ended: too many at once` : ""}${error ? ". " + error : ""}`, error || held ? "Failed" : "Success");
  try {
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH), answer = new Map(((await call(ctx, "POST", "/boats", { rows: batch })).results || []).map(r => [r.ext_id, r]));
      db.transaction(() => { for (const row of batch) {
        const a = answer.get(row.ext_id) || { status: "rejected", reason: "The Portal gave no answer for this row" }, bad = a.status === "rejected";
        if (bad) out.refused.push({ id: row.ext_id, why: a.reason }); else if (row.deleted) out.ended++; else out.sent++;
        if (a.warning) out.check.push({ id: row.ext_id, name: `${row.class} ${row.sail_no ?? ""}`.trim(), why: a.warning });
        if (bad && row.deleted) continue;
        save.run({ id: row.ext_id, hash: bad || a.warning ? null : row.deleted ? "ended" : hashOf(row), status: a.registration ?? (row.deleted ? "ended" : null), owner: a.owner_status ?? null, sail: a.sail_no ?? null, note: bad ? a.reason : a.warning ?? null, at: new Date().toISOString() });
      } })();
    }
    const last = db.prepare("SELECT value FROM settings WHERE key = 'rya.boats.since'").get(), got = await call(ctx, "GET", "/status?since=" + encodeURIComponent(last ? last.value : "2020-01-01T00:00:00Z"));
    const put = db.prepare("UPDATE rya_boats SET status = ?, owner_status = ?, sail_no = ?, note = coalesce(?, CASE WHEN status = 'sent_back' THEN NULL ELSE note END) WHERE boat_id = ? AND status <> 'ended'");
    db.transaction(() => {
      for (const b of got.boats || []) if (b.ext_id) put.run(b.registration, b.owner_status, b.sail_no ?? null, b.note ?? null, b.ext_id);
      if (got.as_of) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('rya.boats.since', ?)").run(got.as_of);
    })();
  } catch (e) { log(e.message); throw e; }
  if (rows.length || held) log();
  return out;
}

module.exports = { classCode, plan, sync };
