// Sends the club's members to the RYA Portal through its Feed, and reads back what the State decided.
// Emergency contacts are never sent. Config: RYA_FEED_URL, RYA_FEED_KEY, RYA_JOBS, RYA_HOUR.
const crypto = require("crypto");
const { audit } = require("./access");
const { textDate } = require("./import/convert");
const { sydney, startDaily } = require("./daily");

const s = v => String(v ?? "").trim();
const isTrue = v => /^(true|yes|active|1)$/i.test(s(v));
const TYPES = { full: "senior", affiliate: "affiliate" };
const BATCH = 200;
const PARTICLES = new Set(["van", "von", "de", "den", "der", "da", "di", "du", "la", "le", "st", "st.", "ten", "ter"]);

/** The July to June season a day (yyyy-mm-dd) falls in. */
function seasonOf(day) {
  const y = Number(day.slice(0, 4)) - (Number(day.slice(5, 7)) < 7 ? 1 : 0);
  return { label: `${y}-${String((y + 1) % 100).padStart(2, "0")}`, start: `${y}-07-01` };
}

/** "Jan van der Berg" -> Jan / van der Berg. The State can correct a wrong split, and we cannot change it back. */
function splitName(name) {
  const w = s(name).split(/\s+/).filter(Boolean);
  if (w.length < 2) return null;
  let i = w.length - 1;
  while (i > 1 && PARTICLES.has(w[i - 1].toLowerCase())) i--;
  return { given_name: w.slice(0, i).join(" "), family_name: w.slice(i).join(" ") };
}

/** One members row as a Feed row, or { skip: reason }. warn lists details left out because the Portal would refuse them. */
function toRow(m, season) {
  if (!isTrue(m.active)) return { skip: "not active" };
  const end = textDate(s(m.end_date)).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(end) && end < season.start) return { skip: "membership ended " + end };
  const type = TYPES[s(m.membership).toLowerCase()], name = splitName(m.member_name), warn = [];
  if (!s(m.id)) return { skip: "no member ID", check: true };
  if (!type) return { skip: `membership type "${s(m.membership)}" is not Full or Affiliate`, check: true };
  if (!name) return { skip: "needs a given name and a family name", check: true };
  const keep = (label, value, ok) => { if (value && !ok) warn.push(label); return value && ok ? value : null; };
  const email = s(m.email).toLowerCase(), phone = s(m.phone), address = [m.address_line, m.suburb, m.postcode].map(s).filter(Boolean).join(", ");
  return { warn, row: { ext_id: s(m.id), season: season.label, ...name, type,
    email: keep("email", email, /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)),
    phone: keep("phone", phone, phone.length >= 6 && phone.length <= 30),
    address: keep("address", address, address.length >= 3 && address.length <= 300),
    ...(type === "affiliate" && s(m.home_club) ? { home_club: s(m.home_club) } : {}),
    paid: isTrue(m.paid_up) } };
}
/** More than a quarter of the list, and more than five, is a mistake until a person says otherwise. */
const tooMany = (n, of) => n > 5 && n > of / 4;
const hashOf = row => crypto.createHash("sha256").update(JSON.stringify(row)).digest("hex");

/** What would be sent now: new and changed members, those to end, and those a person should look at. */
function plan(db, today = sydney().day) {
  const season = seasonOf(today), known = new Map(db.prepare("SELECT * FROM rya_members WHERE season = ?").all(season.label).map(r => [r.member_id, r]));
  const send = [], check = [], members = [], here = new Set();
  for (const m of db.prepare("SELECT * FROM members ORDER BY rowid").all()) {
    const r = toRow(m, season);
    if (r.skip) { if (r.check) { check.push({ id: s(m.id), name: s(m.member_name), why: r.skip }); here.add(s(m.id)); } continue; }   // unclear, so neither sent nor ended
    here.add(r.row.ext_id); members.push({ id: r.row.ext_id, name: s(m.member_name) });
    if (r.warn.length) check.push({ id: r.row.ext_id, name: s(m.member_name), why: `${r.warn.join(" and ")} left out: not in a form the Portal takes` });
    const old = known.get(r.row.ext_id);
    if (!old || old.hash !== hashOf(r.row)) send.push(r.row);
  }
  const live = [...known.values()].filter(k => k.status && k.status !== "lapsed");
  const end = live.filter(k => !here.has(k.member_id)).map(k => ({ ext_id: k.member_id, season: season.label, deleted: true }));
  return { season, send, end, check, members, current: members.length, tooMany: tooMany(end.length, live.length) };
}

/** One call to the Feed. A 5xx or dropped connection is tried three times: sending the same rows again is safe. */
async function call(ctx, method, path, body) {
  const { ryaFeedUrl, ryaFeedKey } = ctx.config;
  let last;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, ctx.wait ?? 2000 * i));
    let r;
    try {
      r = await ctx.fetch(String(ryaFeedUrl).replace(/\/+$/, "") + path, { method, signal: AbortSignal.timeout(30000),
        headers: { "x-club-key": ryaFeedKey, "Content-Type": "application/json", Accept: "application/json" }, body: body && JSON.stringify(body) });
    } catch (e) { last = e; continue; }
    const j = await r.json().catch(() => ({}));
    if (r.status === 200) return j;
    last = new Error(`HTTP ${r.status}: ${j.error || ""} ${j.reason || ""}`.trim());
    if (r.status < 500) throw last;
  }
  throw last;
}

/**
 * Sends the changes, then reads the State's answers. opts.allowMany: end members even when it is more than a quarter of the list.
 * Returns { sent, ended, refused: [{id, why}], held, check }.
 */
async function sync(ctx, opts = {}) {
  const { db, config } = ctx;
  if (!config.ryaFeedUrl || !config.ryaFeedKey) throw new Error("Set RYA_FEED_URL and RYA_FEED_KEY in .env");
  const p = plan(db, opts.today), held = p.tooMany && !opts.allowMany ? p.end.length : 0;
  const rows = [...p.send, ...(held ? [] : p.end)], out = { sent: 0, ended: 0, refused: [], held, check: p.check };
  const save = db.prepare(`INSERT INTO rya_members (member_id, season, hash, status, arya_no, note, sent_at) VALUES (@id, @season, @hash, @status, @arya, @note, @at)
    ON CONFLICT (member_id, season) DO UPDATE SET hash = excluded.hash, status = coalesce(excluded.status, status), arya_no = coalesce(excluded.arya_no, arya_no), note = excluded.note, sent_at = excluded.sent_at`);
  try {
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH), answer = new Map(((await call(ctx, "POST", "/memberships", { rows: batch })).results || []).map(r => [r.ext_id, r]));
      db.transaction(() => { for (const row of batch) {
        const a = answer.get(row.ext_id) || { status: "rejected", reason: "The Portal gave no answer for this row" }, bad = a.status === "rejected";
        if (bad) out.refused.push({ id: row.ext_id, why: a.reason }); else if (row.deleted) out.ended++; else out.sent++;
        if (a.warning) out.check.push({ id: row.ext_id, name: `${row.given_name} ${row.family_name}`, why: a.warning });
        // A refused end keeps its hash, so it is tried again. Any other refused row has no hash, so it is sent again too.
        if (bad && row.deleted) continue;
        save.run({ id: row.ext_id, season: row.season, hash: bad ? null : row.deleted ? "ended" : hashOf(row), status: a.membership_status ?? (row.deleted ? "lapsed" : null), arya: a.arya_no ?? null, note: bad ? a.reason : a.warning ?? null, at: new Date().toISOString() });
      } })();
    }
    await readAnswers(ctx);
  } catch (e) { log(db, out, e.message); throw e; }
  if (rows.length || held) log(db, out);
  return out;
}

/** Counts only: names and contact details stay out of the log. */
function log(db, out, error) {
  const text = `${out.sent} sent, ${out.ended} ended, ${out.refused.length} refused` + (out.held ? `, ${out.held} not ended: too many at once` : "");
  audit(db, { email: "system (RYA)" }, "ryaMembers", "members", "Members", "", "RYA Portal", "", error ? `${text}. ${error}` : text, error || out.held ? "Failed" : "Success");
}

/** Keeps the State's decision, ARYA number and note beside each member. */
async function readAnswers(ctx) {
  const { db } = ctx, last = db.prepare("SELECT value FROM settings WHERE key = 'rya.members.since'").get();
  const got = await call(ctx, "GET", "/status?since=" + encodeURIComponent(last ? last.value : "2020-01-01T00:00:00Z"));
  const put = db.prepare("UPDATE rya_members SET status = ?, arya_no = coalesce(?, arya_no), note = coalesce(?, CASE WHEN status = 'returned' THEN NULL ELSE note END) WHERE member_id = ? AND season = ?");
  db.transaction(() => {
    for (const m of got.memberships || []) put.run(m.membership_status, m.arya_no ?? null, m.note ?? null, m.ext_id, m.season);
    if (got.as_of) db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('rya.members.since', ?)").run(got.as_of);
  })();
}

/** Daily from RYA_HOUR (Sydney), only with RYA_JOBS=1. */
function startRyaJobs({ db, config }) {
  if (!config.ryaJobs) return () => {};
  return startDaily({ db }, "ryaMembers", config.ryaHour, async () => {
    const ctx = { db, config, fetch };
    await sync(ctx);
    await require("./rya-boats").sync(ctx);   // after the members, so each boat finds its owner
  });
}

module.exports = { seasonOf, splitName, toRow, plan, sync, call, hashOf, tooMany, startRyaJobs };
