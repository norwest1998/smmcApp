// Committee elections: nominations, seconding, voting, tally, appointment.
// Port of smmc-AI "Committee nominations" (election.js, nominations.js). Same action names and response
// shapes, so nominations.html and committeeFormation.js work unchanged.
//
// Assumed existing tables (adjust the two adapters below if the import named them differently):
// Tables used (as created by migration 003, flags are the text TRUE / FALSE as in the Sheets):
//   members(id, active, member_name, email, phone, committee)
//   committee(_id, role, member, email, phone, notify_member_application, approve_member_application,
//             start_of_term, end_of_term, constitutional_office_bearers, committee_id)
//   committee_roles(id, role, office_bearer, active)
// Config (.env): BALLOT_SALT (required), PORTAL_URL, SECRETARY_EMAIL, ELECTION_ADMIN_ROLES (default "admin").
const crypto = require("crypto");

const OUT = { APP: "✅ APPOINTED", ELECT: "🏆 ELECTED", NOT: "✖ NOT ELECTED", TIE: "⚖ TIE", HOLD: "➖ HOLDS HIGHER ROLE" };
const SIGN_NOMINATE = "I confirm I am a financial member authorized to nominate and accept this as my online signature.";
const SIGN_SECOND = "I second this nomination and confirm I am a financial member authorized to second it and accept this as my online signature.";
const SIGN_ACCEPT = "I, the nominated, accept this nomination and accept this as my online signature.";

const norm = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim().toLowerCase();
const fill = (s, m) => String(s).replace(/#\{(\w+)\}|\{\$(\w+)\}/g, (x, a, b) => ((a || b) in m ? m[a || b] : x));
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const fmt = d => new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Australia/Sydney" }).format(d);
const fmtDay = d => d ? new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Sydney" }).format(d) : "";
const ymd = d => d ? d.toISOString().slice(0, 10) : "";
const iso = d => d && !isNaN(d) && d.getTime() ? d.toISOString() : "";
const fail = msg => { throw new Error(msg); };

function parseDate(s) {                                  // yyyy-mm-dd[Thh:mm], yyyy/mm/dd, dd/mm/yyyy, or full ISO
  s = String(s || "").trim(); let m;
  if (/Z$|[+-]\d\d:\d\d$/.test(s)) return new Date(s);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) return new Date(+m[3], m[2] - 1, +m[1], 23, 59);
  if ((m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/)))
    return new Date(+m[1], m[2] - 1, +m[3], m[4] ? +m[4] : 23, m[5] ? +m[5] : 59);
  return new Date(s);
}

// ---------- adapters over existing tables ----------
function loadMembers(db, all) {
  return db.prepare("SELECT id, member_name AS name, active AS status, email, phone, committee FROM members").all()
    .map(r => ({ id: r.id, name: String(r.name || "").trim(), email: String(r.email || "").trim(), phone: String(r.phone || "").trim(),
      active: ["active", "true", "yes", "y", "1"].includes(norm(r.status)), committee: r.committee === 1 || norm(r.committee) === "true" }))
    .filter(m => m.name && (all || (m.active && m.email)));
}

// ---------- context helpers ----------
const cfg = (ctx, k, d) => (ctx.config && ctx.config[k]) || process.env[k] || d;
const isAdmin = (ctx, role) => String(cfg(ctx, "ELECTION_ADMIN_ROLES", "admin")).split(",").map(norm).includes(norm(role));
const portal = (ctx, q) => (cfg(ctx, "PORTAL_URL", "") || "") + (q ? "?" + q : "");

function getElection(db) {
  const r = db.prepare("SELECT * FROM elec_seasons ORDER BY rowid DESC LIMIT 1").get();
  if (!r) return { id: "", phase: "DRAFT", nomCloseAt: new Date(0), voteCloseAt: new Date(0), year: "" };
  const d = x => x ? new Date(x) : null;
  return { id: r.id, year: r.id, phase: r.phase, nomCloseAt: d(r.nom_close_at), voteCloseAt: d(r.vote_close_at),
    termStart: d(r.term_start), termEnd: d(r.term_end), voteSentAt: r.vote_sent_at || "", reminderSentAt: r.reminder_sent_at || "", frozenAt: r.frozen_at || "" };
}
const setElection = (db, el, col, val) => db.prepare(`UPDATE elec_seasons SET ${col} = ? WHERE id = ?`).run(val instanceof Date ? val.toISOString() : val, el.id);
const setPhase = (db, el, p) => setElection(db, el, "phase", p);

function seatMap(db) {
  const m = {};
  db.prepare("SELECT * FROM elec_positions").all().forEach(r => m[norm(r.position)] =
    { name: r.position, role: r.committee_role || r.position, seats: r.seats || 1, order: r.sort_order || 99 });
  return m;
}
const byOrder = seats => Object.keys(seats).sort((a, b) => seats[a].order - seats[b].order);

function audit(ctx, event, recordId, detail, value) {      // best effort: never blocks the action
  try {
    if (ctx.audit) return ctx.audit(event, recordId, detail, value);
    try { require("../access").audit(ctx.db, ctx.user, event, "elections", "Elections", recordId, detail, "", value); } catch (_) { /* main audit log is best effort too */ }
    ctx.db.exec("CREATE TABLE IF NOT EXISTS elec_log (at TEXT DEFAULT (datetime('now')), event TEXT, record_id TEXT, detail TEXT, value TEXT)");
    ctx.db.prepare("INSERT INTO elec_log (event, record_id, detail, value) VALUES (?,?,?,?)").run(event, String(recordId || ""), String(detail || ""), String(value || ""));
  } catch (_) { /* ignore */ }
}

function template(db, id) {
  const t = db.prepare("SELECT * FROM elec_templates WHERE id = ?").get(id);
  if (!t) fail("Template not found: " + id);
  return t;
}
// recipients: [{ email, name, subject?, body }]. Uses ctx.mail.send({ to, cc, subject, html }) from src/mail.js.
async function sendMail(ctx, subject, cc, recipients) {
  if (!ctx.mail || !ctx.mail.send) fail("Mail is not configured (SMTP_HOST, SMTP_USER, SMTP_PASS, MAIL_FROM)");
  for (const r of recipients) await ctx.mail.send({ to: r.email, cc: cc || undefined, subject: r.subject || subject, html: r.body });
}
async function mailSafe(ctx, id, tid, fn) {                  // a mail failure must not undo the action
  try { await fn(); } catch (err) { audit(ctx, "EMAIL_FAILED", id, tid, err.message); }
}

// ---------- identity ----------
function whoAmI(ctx, needMember) {
  const u = ctx.user || fail("Please sign in again");
  const me0 = loadMembers(ctx.db).find(m => norm(m.email) === norm(u.email));
  const admin = isAdmin(ctx, u.role);
  if (!me0 && (needMember || !admin)) fail("Your login (" + u.email + ") doesn't match an active member. Contact the Secretary.");
  const me = me0 || { name: u.name || u.email, email: u.email, admin: true, nonMember: true };
  return { me, role: u.role, el: getElection(ctx.db) };
}
function nomOpen(el) { if (el.phase !== "NOMINATIONS" || new Date() > el.nomCloseAt) fail("Nominations are closed"); }
function needPhase(db, ph) { const p = getElection(db).phase; if (p !== ph) fail("Not allowed in phase " + p); }

// ---------- state ----------
function nomState(db, season) {
  return db.prepare(`SELECT n.*, s.seconder AS s_name, s.seconder_email AS s_email,
      EXISTS (SELECT 1 FROM elec_acceptances a WHERE a.season = n.season AND a.nom_id = n.nom_id) AS accepted
    FROM elec_nominations n LEFT JOIN elec_seconders s ON s.season = n.season AND s.nom_id = n.nom_id
    WHERE n.season = ? ORDER BY CAST(substr(n.nom_id, 5) AS INTEGER)`).all(season)
    .map(n => ({ id: n.nom_id, position: n.position, nominee: n.nominee, nominator: n.nominator, nominatorEmail: n.nominator_email,
      seconder: n.s_name ? String(n.s_name).trim() : "", seconderEmail: n.s_email || "", accepted: !!n.accepted, declined: norm(n.status) === "declined" }));
}
const contested = (db, season) => db.prepare("SELECT * FROM elec_candidates WHERE season = ? AND type = 'CONTESTED'").all(season);
const outcomes = (db, season) => Object.fromEntries(db.prepare("SELECT * FROM elec_results WHERE season = ?").all(season).map(r => [r.nom_id, r]));

// The old Dashboard sheet, computed on demand instead of stored.
function board(db, el) {
  const active = {}; loadMembers(db).forEach(m => active[norm(m.name)] = 1);
  const cont = {}; contested(db, el.id).forEach(c => cont[c.nom_id] = 1);
  const out = outcomes(db, el.id), nominating = el.phase === "NOMINATIONS" || el.phase === "DRAFT";
  return nomState(db, el.id).map(n => {
    const valid = !!active[norm(n.nominee)], seconded = !!n.seconder && !!active[norm(n.seconder)];
    let status = "Incomplete";
    if (n.declined) status = "🚫 DECLINED"; else if (!valid) status = "❌ INVALID MEMBER";
    else if (seconded && n.accepted) status = "🔒 VALID & LOCKED"; else if (!nominating) status = "❌ LAPSED";
    let action = n.declined ? "Nominee declined" : !valid ? "Nominee is not an active member"
      : (seconded && n.accepted) ? "Nomination complete" : !nominating ? "Not completed before close"
      : !n.accepted ? "Awaiting nominee" : "Awaiting seconder";
    let votes = ""; const o = out[n.id];
    if ((el.phase === "FINAL" || el.phase === "REVIEW") && o) { votes = o.votes; status = o.outcome; action = ""; }
    else if (el.phase === "VOTING" && cont[n.id]) { votes = "🗳 Voting"; action = "On the ballot"; }
    return { ID: n.id, Position: n.position, Nominee: n.nominee, Nominator: n.nominator, Seconder: seconded ? n.seconder : "",
      "Seconded?": seconded ? "✅ Yes" : "❌ No", "Accepted?": n.accepted ? "✅ Yes" : "❌ No", "Votes For": votes, Status: status, "Actions?": action };
  });
}

// ---------- voting keys ----------
function voteKey(ctx, email, el, nomId) {
  const salt = cfg(ctx, "BALLOT_SALT"); if (!salt) fail("BALLOT_SALT is not set");
  return crypto.createHmac("sha256", salt).update(norm(email) + "|" + el.id + "|" + nomId).digest("base64");
}
function myVotes(ctx, me, el, cands) {
  const have = new Set(ctx.db.prepare("SELECT key_hash FROM elec_votes WHERE season = ?").all(el.id).map(r => r.key_hash));
  const out = {}; cands.forEach(c => { if (have.has(voteKey(ctx, me.email, el, c.nom_id))) out[c.nom_id] = 1; });
  return out;
}

// ================= member actions =================
function nomCtx(p, ctx) {
  const { me, role, el } = whoAmI(ctx), db = ctx.db, all = nomState(db, el.id), member = !me.nonMember, seats = seatMap(db), mine = norm(me.name);
  const now = new Date(), open = el.phase === "NOMINATIONS" && now <= el.nomCloseAt, voting = el.phase === "VOTING" && now <= el.voteCloseAt;
  const cands = voting ? contested(db, el.id) : [], voted = voting ? myVotes(ctx, me, el, cands) : {};
  const used = {}; cands.forEach(c => { if (voted[c.nom_id]) used[norm(c.position)] = (used[norm(c.position)] || 0) + 1; });
  return { success: true, me: me.name, admin: isAdmin(ctx, role), season: el.id, phase: el.phase, open, voting,
    closeAt: iso(el.nomCloseAt), voteCloseAt: iso(el.voteCloseAt),
    positions: byOrder(seats).map(k => ({ name: seats[k].name, seats: seats[k].seats })),
    members: loadMembers(db).map(m => m.name).sort(),
    board: board(db, el).map(r => {
      const n = all.find(x => x.id === r.ID) || {}, c = cands.find(x => x.nom_id === r.ID), pk = norm(r.Position);
      return { id: r.ID, position: r.Position, nominee: r.Nominee, nominator: r.Nominator, seconder: r.Seconder,
        seconded: r["Seconded?"], accepted: r["Accepted?"], votes: r["Votes For"], status: r.Status, action: r["Actions?"],
        summary: { position: n.position, nominee: n.nominee, nominator: n.nominator },
        canAccept: member && open && !n.declined && !n.accepted && norm(n.nominee) === mine,
        canSecond: member && open && !n.declined && n.accepted && !n.seconder && !!n.id && norm(n.nominator) !== mine && norm(n.nominee) !== mine,
        voted: !!(c && voted[c.nom_id]),
        canVote: member && !!c && !voted[c.nom_id] && (used[pk] || 0) < ((seats[pk] || {}).seats || 1) };
    }) };
}

async function nominate(p, ctx) {
  const { me, el } = whoAmI(ctx, true), db = ctx.db; nomOpen(el);
  if (p.agree !== true) fail("Please tick the confirmation box");
  const pos = seatMap(db)[norm(p.position)] || fail("Unknown position");
  const nominee = loadMembers(db).find(m => norm(m.name) === norm(p.nominee)) || fail("The nominee must be an active member");
  if (norm(nominee.name) === norm(me.name)) fail("You can't nominate yourself. Ask another member to nominate you.");
  const id = db.transaction(() => {
    const all = nomState(db, el.id);
    if (all.some(n => !n.declined && norm(n.position) === norm(pos.name) && norm(n.nominee) === norm(nominee.name)))
      fail(nominee.name + " is already nominated for " + pos.name);
    const nid = "NOM-" + (Math.max(0, ...all.map(n => parseInt(String(n.id).replace(/\D/g, ""), 10) || 0)) + 1);
    db.prepare(`INSERT INTO elec_nominations (season, nom_id, position, nominee, nominee_email, nominator, nominator_email)
      VALUES (?,?,?,?,?,?,?)`).run(el.id, nid, pos.name, nominee.name, nominee.email, me.name, me.email);
    return nid;
  })();
  audit(ctx, "NOMINATE", id, pos.name, nominee.name + " by " + me.name);
  await mailSafe(ctx, id, "TMNOM002", async () => {
    const t = template(db, "TMNOM002");
    const v = { member: nominee.name, position: pos.name, nominator: me.name, nominationLink: portal(ctx, "n=" + id), closeDate: fmt(el.nomCloseAt), electionYear: el.year };
    await sendMail(ctx, fill(t.subject, v), t.cc, [{ email: nominee.email, name: nominee.name, body: fill(t.body, v) }]);
  });
  return { success: true, id };
}

async function respond(p, ctx, kind) {                     // accept | decline | second
  const { me, el } = whoAmI(ctx, true), db = ctx.db; nomOpen(el);
  if (kind !== "decline" && p.agree !== true) fail("Please tick the confirmation box");
  const n = db.transaction(() => {
    const x = nomState(db, el.id).find(r => r.id === p.id) || fail("Nomination not found");
    if (x.declined) fail("This nomination was declined");
    const mine = norm(me.name);
    if (kind === "second") {
      if (mine === norm(x.nominator) || mine === norm(x.nominee)) fail("The nominator and nominee can't second");
      if (!x.accepted) fail("The nominee hasn't accepted yet");
      if (x.seconder) fail("This nomination has already been seconded");
      db.prepare("INSERT INTO elec_seconders (season, nom_id, seconder, seconder_email, signature, statement) VALUES (?,?,?,?,?,?)")
        .run(el.id, x.id, me.name, me.email, SIGN_SECOND,
          "You are seconding the nomination of " + x.nominee + " for the position of " + x.position + " (Nominated by " + x.nominator + ").");
    } else {
      if (mine !== norm(x.nominee)) fail("Only the nominee can respond to this nomination");
      if (x.accepted) fail("This nomination has already been accepted");
      if (kind === "accept") db.prepare("INSERT INTO elec_acceptances (season, nom_id, signature, statement) VALUES (?,?,?,?)")
        .run(el.id, x.id, SIGN_ACCEPT, "I, " + x.nominee + ", hereby accept the nomination for the position of " + x.position + " (Nominated by " + x.nominator + ").");
      else db.prepare("UPDATE elec_nominations SET status = 'DECLINED' WHERE season = ? AND nom_id = ?").run(el.id, x.id);
    }
    return x;
  })();
  audit(ctx, kind.toUpperCase(), n.id, n.position, me.name);
  if (kind !== "second") await mailSafe(ctx, n.id, "TMNOM003", async () => {
    const t = template(db, "TMNOM003"), members = loadMembers(db);
    const v = { position: n.position, nominee: n.nominee, nominator: n.nominator, decision: kind === "accept" ? "accepted" : "declined",
      nominationLink: portal(ctx), closeDate: fmt(el.nomCloseAt), electionYear: el.year };
    const to = [n.nominee, n.nominator].map(x => members.find(m => norm(m.name) === norm(x))).filter(Boolean);
    await sendMail(ctx, fill(t.subject, v), t.cc, to.map(m => ({ email: m.email, name: m.name, body: fill(t.body, Object.assign({ member: m.name }, v)) })));
  });
  return { success: true };
}

async function vote(p, ctx) {
  const { me, el } = whoAmI(ctx, true), db = ctx.db;
  if (el.phase !== "VOTING" || new Date() > el.voteCloseAt) fail("Voting is closed");
  if (p.agree !== true) fail("Please tick the confirmation box");
  const c = contested(db, el.id).find(x => x.nom_id === p.id) || fail("This nominee is not on the ballot");
  const seats = (seatMap(db)[norm(c.position)] || { seats: 1 }).seats, key = voteKey(ctx, me.email, el, c.nom_id);
  const dup = db.transaction(() => {
    if (db.prepare("SELECT 1 FROM elec_votes WHERE season = ? AND key_hash = ?").get(el.id, key)) return true;
    const used = contested(db, el.id).filter(x => norm(x.position) === norm(c.position))
      .filter(x => db.prepare("SELECT 1 FROM elec_votes WHERE season = ? AND key_hash = ?").get(el.id, voteKey(ctx, me.email, el, x.nom_id))).length;
    if (used >= seats) fail("You have already used your " + seats + (seats > 1 ? " votes" : " vote") + " for " + c.position);
    db.prepare("INSERT INTO elec_votes (season, key_hash, position, nom_id) VALUES (?,?,?,?)").run(el.id, key, c.position, c.nom_id);
    return false;
  })();
  if (dup) {
    audit(ctx, "DUPLICATE_VOTE", c.nom_id, c.position, key.slice(0, 16));
    await mailSafe(ctx, c.nom_id, "TMVOTE002", async () => {
      const t = template(db, "TMVOTE002"), v = { member: me.name, nominee: c.nominee, position: c.position,
        closeDate: fmt(el.voteCloseAt), electionYear: el.year, ballotLink: portal(ctx, "vote=1") };
      await sendMail(ctx, fill(t.subject, v), "", [{ email: me.email, name: me.name, body: fill(t.body, v) }]);
    });
    fail("You have already voted for " + c.nominee + ". Only one vote per nominee is allowed; a warning has been emailed to you.");
  }
  audit(ctx, "VOTE", c.nom_id, c.position, key.slice(0, 16));
  return { success: true };
}

// ================= invites and reminders =================
async function sendNominationInvites(ctx) {
  const el = getElection(ctx.db), t = template(ctx.db, "TMNOM001"), close = fmt(el.nomCloseAt);
  const recips = loadMembers(ctx.db).map(m => ({ email: m.email, name: m.name, body: fill(t.body, { member: m.name, closeDate: close, electionYear: el.year, nominationLink: portal(ctx) }) }));
  await sendMail(ctx, fill(t.subject, { closeDate: close, electionYear: el.year }), t.cc, recips);
  audit(ctx, "EMAIL_SENT", el.id, "TMNOM001", recips.length + " members");
  return recips.length;
}
async function sendVoteInvites(ctx) {
  const el = getElection(ctx.db), t = template(ctx.db, "TMVOTE001"), close = fmt(el.voteCloseAt);
  const recips = loadMembers(ctx.db).map(m => ({ email: m.email, name: m.name, body: fill(t.body, { member: m.name, closeDate: close, electionYear: el.year, ballotLink: portal(ctx, "vote=1") }) }));
  await sendMail(ctx, fill(t.subject, { closeDate: close, electionYear: el.year }), t.cc, recips);
  setElection(ctx.db, el, "vote_sent_at", new Date());
  audit(ctx, "EMAIL_SENT", el.id, "TMVOTE001", recips.length + " members");
  return recips.length;
}
async function sendVoteReminder(ctx) {                     // members who have not voted at all yet
  const el = getElection(ctx.db), t = template(ctx.db, "TMVOTE003"), close = fmt(el.voteCloseAt), cands = contested(ctx.db, el.id);
  const recips = loadMembers(ctx.db).filter(m => !Object.keys(myVotes(ctx, m, el, cands)).length)
    .map(m => ({ email: m.email, name: m.name, body: fill(t.body, { member: m.name, closeDate: close, electionYear: el.year, ballotLink: portal(ctx, "vote=1") }) }));
  if (recips.length) await sendMail(ctx, fill(t.subject, { closeDate: close, electionYear: el.year }), t.cc, recips);
  setElection(ctx.db, el, "reminder_sent_at", new Date());
  audit(ctx, "EMAIL_SENT", el.id, "TMVOTE003", recips.length + " members");
  return recips.length;
}

// ================= close, tally, finalise =================
async function closeNominations(ctx) {
  const db = ctx.db, el = getElection(db); if (el.phase !== "NOMINATIONS") fail("Nominations are not open");
  const seats = seatMap(db), members = loadMembers(db);
  const emailOf = n => (members.find(m => norm(m.name) === norm(n)) || {}).email || "";
  const out = db.transaction(() => {
    const seen = {}, by = {};
    board(db, el).filter(r => r.Status.includes("VALID & LOCKED")).forEach(r => {
      const p = norm(r.Position), k = p + "|" + norm(r.Nominee);
      if (!seats[p]) fail("Add '" + r.Position + "' to the positions table");
      if (seen[k]) return; seen[k] = 1; (by[p] = by[p] || []).push(r);
    });
    const taken = {}, rows = [];
    byOrder(seats).filter(p => by[p]).forEach(p => {
      const list = by[p].filter(r => { if (taken[norm(r.Nominee)]) { rows.push([r.ID, r.Position, r.Nominee, "", "SKIPPED"]); return false; } return true; });
      const type = list.length > seats[p].seats ? "CONTESTED" : "UNOPPOSED";
      list.forEach(r => { rows.push([r.ID, r.Position, r.Nominee, emailOf(r.Nominee), type]); if (type === "UNOPPOSED") taken[norm(r.Nominee)] = 1; });
    });
    db.prepare("DELETE FROM elec_candidates WHERE season = ?").run(el.id);
    const ins = db.prepare("INSERT INTO elec_candidates (season, nom_id, position, nominee, email, type) VALUES (?,?,?,?,?,?)");
    rows.forEach(r => ins.run(el.id, ...r));
    if (rows.some(r => r[4] === "CONTESTED")) setPhase(db, el, "VOTING");
    return rows;
  })();
  audit(ctx, "NOMINATIONS_CLOSED", el.id, out.filter(r => r[4] === "CONTESTED").length + " contested", out.length + " candidates");
  if (out.some(r => r[4] === "CONTESTED")) await sendVoteInvites(ctx); else await finalise(ctx);
}

function tally(ctx, el) {
  const db = ctx.db, seats = seatMap(db), all = db.prepare("SELECT * FROM elec_candidates WHERE season = ?").all(el.id);
  const cands = all.filter(c => c.type !== "SKIPPED"), n = {};
  db.prepare("SELECT nom_id, COUNT(*) c FROM elec_votes WHERE season = ? GROUP BY nom_id").all(el.id).forEach(r => n[r.nom_id] = r.c);
  const votes = c => n[c.nom_id] || 0, won = {}, res = [];
  byOrder(seats).forEach(p => {
    const mine = cands.filter(c => norm(c.position) === p);
    const list = mine.filter(c => !won[norm(c.nominee)]), dropped = mine.filter(c => won[norm(c.nominee)]);
    let win = [], tied = [], left = seats[p].seats;
    if (list.length && list[0].type === "UNOPPOSED") win = list;
    else {
      const over = list.filter(c => String(c.override).toUpperCase() === "Y");        // admin tie-break
      win = over.slice(); left -= over.length;
      const rest = list.filter(c => !over.includes(c)).sort((a, b) => votes(b) - votes(a));
      while (left > 0 && rest.length && votes(rest[0]) > 0) {
        const tier = rest.filter(c => votes(c) === votes(rest[0]));
        if (tier.length <= left) { win = win.concat(tier); left -= tier.length; rest.splice(0, tier.length); }
        else { tied = tier; break; }                                                  // tie for the last seat(s)
      }
    }
    list.forEach(c => res.push([seats[p].name, c.nom_id, c.nominee, c.type === "UNOPPOSED" ? "—" : String(votes(c)),
      win.includes(c) ? (c.type === "UNOPPOSED" ? OUT.APP : OUT.ELECT) : tied.includes(c) ? OUT.TIE : OUT.NOT]));
    dropped.forEach(c => res.push([seats[p].name, c.nom_id, c.nominee, String(votes(c)), OUT.HOLD]));
    win.forEach(c => won[norm(c.nominee)] = 1);
  });
  all.filter(c => c.type === "SKIPPED").forEach(c => res.push([c.position, c.nom_id, c.nominee, "—", OUT.HOLD]));
  db.transaction(() => {
    db.prepare("DELETE FROM elec_results WHERE season = ?").run(el.id);
    const ins = db.prepare("INSERT INTO elec_results (season, position, nom_id, nominee, votes, outcome) VALUES (?,?,?,?,?,?)");
    res.forEach(r => ins.run(el.id, ...r));
  })();
  return res;
}

async function finalise(ctx) {                             // after vote close, or after a tie is resolved
  const db = ctx.db, el = getElection(db);
  if (!["VOTING", "REVIEW", "NOMINATIONS"].includes(el.phase)) fail("Nothing to finalise in phase " + el.phase);
  const res = tally(ctx, el);
  if (res.some(r => r[4] === OUT.TIE)) {
    setPhase(db, el, "REVIEW"); audit(ctx, "TIE", el.id, "Needs a decision in Committee Formation", "");
    await mailSafe(ctx, el.id, "TIE", () => sendMail(ctx, "SMMC election: tie needs a decision", "",
      [{ email: cfg(ctx, "SECRETARY_EMAIL"), name: "Secretary", body: "A tie was found for a seat. Open Member Management > Committee Formation and pick the winner(s)." }]));
    return;
  }
  applyToCommittee(ctx, el);                                // throws on failure -> phase unchanged, next tick retries (idempotent)
  setPhase(db, el, "FINAL"); setElection(db, el, "frozen_at", new Date());   // FINAL blocks every write action
  audit(ctx, "SEASON_FINAL", el.id, res.filter(r => r[4] === OUT.APP || r[4] === OUT.ELECT).length + " appointed", "");
  await sendAppointmentEmail(ctx); await sendAppointmentLetters(ctx);
}

async function sendAppointmentEmail(ctx) {
  const db = ctx.db, el = getElection(db), seats = seatMap(db), res = db.prepare("SELECT * FROM elec_results WHERE season = ?").all(el.id);
  const win = r => r.outcome === OUT.APP || r.outcome === OUT.ELECT;
  await mailSafe(ctx, el.id, "TMCRA001", async () => {
    const t = template(db, "TMCRA001");
    const list = "<ul>" + byOrder(seats).map(p => {
      const w = res.filter(r => norm(r.position) === p && win(r)), vac = seats[p].seats - w.length;
      const how = w.length && w.every(r => r.outcome === OUT.APP) ? "unopposed" : "elected";
      return "<li><b>" + esc(seats[p].name) + "</b>: " + (w.length ? esc(w.map(r => r.nominee).join(", ")) + " (" + how + ")" + (vac > 0 ? " + " + vac + " vacant" : "") : "Vacant") + "</li>";
    }).join("") + "</ul>";
    await sendMail(ctx, fill(t.subject, { electionYear: el.year }), t.cc, loadMembers(db).map(m => ({ email: m.email, name: m.name,
      body: fill(t.body, { member: m.name, electionYear: el.year, appointmentList: list }) })));
  });
}
async function sendAppointmentLetters(ctx) {               // TMCRA002: personal letter to each successful nominee
  const db = ctx.db, el = getElection(db), members = loadMembers(db, true);
  await mailSafe(ctx, el.id, "TMCRA002", async () => {
    const t = template(db, "TMCRA002");
    for (const r of db.prepare("SELECT * FROM elec_results WHERE season = ? AND outcome IN (?,?)").all(el.id, OUT.APP, OUT.ELECT)) {
      const m = members.find(x => norm(x.name) === norm(r.nominee)); if (!m || !m.email) continue;
      const v = { member: m.name, position: r.position, electionYear: el.year, termStart: fmtDay(el.termStart), termEnd: fmtDay(el.termEnd), how: r.outcome === OUT.APP ? "unopposed" : "elected" };
      await sendMail(ctx, fill(t.subject, v), t.cc, [{ email: m.email, name: m.name, body: fill(t.body, v) }]);
    }
  });
}

// Writes the winners into the committee table. Re-run safe: re-elected members keep their row, outgoing rows are reused.
function applyToCommittee(ctx, el) {
  const db = ctx.db, seats = seatMap(db), members = loadMembers(db, true);
  if (!el.termStart || !el.termEnd) fail("Set TermStart and TermEnd for the season");
  const res = db.prepare("SELECT * FROM elec_results WHERE season = ?").all(el.id);
  const officer = {}; db.prepare("SELECT role, office_bearer FROM committee_roles").all().forEach(r => officer[norm(r.role)] = String(r.office_bearer).toUpperCase() === "TRUE" || r.office_bearer === 1);   // TRUE / FALSE text
  const byName = n => members.find(m => norm(m.name) === norm(n)) || {}, touched = {};
  const upd = db.prepare(`UPDATE committee SET role=@role, member=@member, email=@email, phone=@phone, notify_member_application=@ob,
    approve_member_application=@ob, start_of_term=@s, end_of_term=@e, constitutional_office_bearers=@ob WHERE _id=@id`);
  const vacate = db.prepare("UPDATE committee SET member='', email='', phone='' WHERE _id = ?");
  const add = db.prepare(`INSERT INTO committee (committee_id, role, member, email, phone, notify_member_application, approve_member_application,
    start_of_term, end_of_term, constitutional_office_bearers) VALUES (@cid,@role,@member,@email,@phone,@ob,@ob,@s,@e,@ob)`);
  let seq = Date.now();
  db.transaction(() => {
    const before = db.prepare("SELECT _id AS id, * FROM committee").all();
    for (const p of Object.keys(seats)) {                  // only roles listed in positions; other roles untouched
      const role = seats[p].role, ob = officer[norm(role)] ? "TRUE" : "FALSE";
      const winners = res.filter(r => norm(r.position) === p && (r.outcome === OUT.APP || r.outcome === OUT.ELECT)).map(r => r.nominee);
      const ofRole = before.filter(r => norm(r.role) === norm(role));
      const keep = ofRole.filter(r => winners.some(w => norm(w) === norm(r.member)));
      const free = ofRole.filter(r => !keep.includes(r));
      const fresh = winners.filter(w => !keep.some(r => norm(r.member) === norm(w)));
      const f = (id, n) => { const m = byName(n); return { id, role, member: n, email: m.email || "", phone: m.phone || "", ob, s: ymd(el.termStart), e: ymd(el.termEnd) }; };
      keep.forEach(r => upd.run(f(r.id, r.member)));
      fresh.forEach(n => {
        const row = free.shift();
        if (row) { touched[norm(row.member)] = row.member; upd.run(f(row.id, n)); } else add.run({ ...f(null, n), cid: "CM" + (seq++).toString(36) });
        touched[norm(n)] = n;
      });
      free.forEach(row => { touched[norm(row.member)] = row.member; vacate.run(row.id); });
    }
    const after = db.prepare("SELECT member FROM committee").all();      // keep members.committee flag in step
    Object.keys(touched).filter(Boolean).forEach(k => {
      const m = members.find(x => norm(x.name) === k); if (!m || !m.id) return;
      const on = after.some(r => norm(r.member) === k);
      if (m.committee !== on) db.prepare("UPDATE members SET committee = ? WHERE id = ?").run(on ? "TRUE" : "FALSE", m.id);
    });
  })();
}

// ================= admin actions =================
const adminOnly = (name, fn) => async (p, ctx) => {
  const w = whoAmI(ctx);
  if (!isAdmin(ctx, w.role)) fail("Committee Formation is for admins only");
  const out = (await fn(p, ctx, w)) || {};
  if (name !== "adminCtx") audit(ctx, "ADMIN_" + name.toUpperCase(), getElection(ctx.db).id, w.me.name, "");
  return Object.assign({ success: true }, out);
};

function adminCtx(_p, ctx) {
  const db = ctx.db, el = getElection(db), dash = board(db, el);
  return { election: { season: el.id, phase: el.phase, nomCloseAt: iso(el.nomCloseAt), voteCloseAt: iso(el.voteCloseAt),
      termStart: ymd(el.termStart), termEnd: ymd(el.termEnd), frozen: !!el.frozenAt },
    counts: { nominations: dash.length, valid: dash.filter(r => /VALID & LOCKED|ELECTED|APPOINTED/.test(r.Status)).length,
      contested: contested(db, el.id).length, votes: db.prepare("SELECT COUNT(*) c FROM elec_votes WHERE season = ?").get(el.id).c },
    ties: db.prepare("SELECT * FROM elec_results WHERE season = ? AND outcome = ?").all(el.id, OUT.TIE).map(r => ({ id: r.nom_id, position: r.position, nominee: r.nominee, votes: r.votes })),
    board: dash.map(r => ({ id: r.ID, position: r.Position, nominee: r.Nominee, nominator: r.Nominator, seconder: r.Seconder,
      accepted: r["Accepted?"], votes: r["Votes For"], status: r.Status })) };
}

async function startSeason(p, ctx) {
  const db = ctx.db, el = getElection(db);
  if (["NOMINATIONS", "VOTING", "REVIEW"].includes(el.phase) && !p.force) fail("Season " + el.id + " is still in " + el.phase + ". Finish it first.");
  const season = String(p.season || "").trim(); if (!/^\d{4}$/.test(season)) fail("Season must be a year, e.g. 2027");
  if (db.prepare("SELECT 1 FROM elec_seasons WHERE id = ?").get(season)) fail("Season " + season + " already exists");
  const nom = parseDate(p.nomCloseAt), vote = parseDate(p.voteCloseAt);
  if (!(nom > new Date())) fail("Nominations close date must be in the future");
  if (!(vote > nom)) fail("Voting must close after nominations close");
  db.prepare("INSERT INTO elec_seasons (id, nom_close_at, vote_close_at, phase, term_start, term_end) VALUES (?,?,?,?,?,?)")
    .run(season, nom.toISOString(), vote.toISOString(), "NOMINATIONS", p.termStart ? parseDate(p.termStart).toISOString() : null, p.termEnd ? parseDate(p.termEnd).toISOString() : null);
  audit(ctx, "SEASON_STARTED", season, "Nominations close " + fmt(nom), "Voting closes " + fmt(vote));
  return { invited: await sendNominationInvites(ctx) };
}

function updateDates(p, ctx) {
  const el = getElection(ctx.db); if (el.phase === "FINAL") fail("This season is final");
  [["nomCloseAt", "nom_close_at"], ["voteCloseAt", "vote_close_at"], ["termStart", "term_start"], ["termEnd", "term_end"]]
    .forEach(([k, col]) => { if (p[k]) setElection(ctx.db, el, col, parseDate(p[k])); });
}

async function sendReminder(_p, ctx) {
  const el = getElection(ctx.db);
  if (el.phase === "NOMINATIONS") return { sent: await sendNominationInvites(ctx) };
  if (el.phase === "VOTING") return { sent: await sendVoteReminder(ctx) };
  fail("Nothing to remind in phase " + el.phase);
}

async function resolveTie(p, ctx) {
  const ids = [].concat(p.ids || []); if (!ids.length) fail("Pick the winning nominee(s)");
  const el = getElection(ctx.db); if (el.phase !== "REVIEW") fail("No tie to resolve");
  const up = ctx.db.prepare("UPDATE elec_candidates SET override = 'Y' WHERE season = ? AND nom_id = ?");
  ctx.db.transaction(() => ids.forEach(id => up.run(el.id, id)))();
  await finalise(ctx);
}

// ================= scheduler =================
async function tick(ctx) {                                 // call hourly; safe to re-run
  const el = getElection(ctx.db), now = new Date();
  if (el.phase === "NOMINATIONS" && now > el.nomCloseAt) await closeNominations(ctx);
  else if (el.phase === "VOTING" && now <= el.voteCloseAt) {
    if (!el.voteSentAt) await sendVoteInvites(ctx);                        // retry if the first send failed
    else if (!el.reminderSentAt && el.voteCloseAt - now < 48 * 3600e3) await sendVoteReminder(ctx);
  } else if (el.phase === "VOTING") await finalise(ctx);
}

const guard = fn => async (p, ctx) => {                    // errors become { success:false, error } as the gateway expects
  try { return await fn(p, ctx); } catch (e) { return { success: false, error: e.message }; }
};
const wrapPublic = fn => Object.assign(guard(fn), { public: true });

module.exports = {
  nomCtx: guard(nomCtx), nominate: guard(nominate),
  accept: guard((p, c) => respond(p, c, "accept")), decline: guard((p, c) => respond(p, c, "decline")), second: guard((p, c) => respond(p, c, "second")),
  vote: guard(vote),
  adminCtx: guard(adminOnly("adminCtx", adminCtx)), startSeason: guard(adminOnly("startSeason", startSeason)),
  updateDates: guard(adminOnly("updateDates", updateDates)),
  sendReminder: guard(adminOnly("sendReminder", sendReminder)),
  closeNominations: guard(adminOnly("closeNominations", async (_p, c) => { needPhase(c.db, "NOMINATIONS"); setElection(c.db, getElection(c.db), "nom_close_at", new Date()); await closeNominations(c); })),
  closeVoting: guard(adminOnly("closeVoting", async (_p, c) => { needPhase(c.db, "VOTING"); setElection(c.db, getElection(c.db), "vote_close_at", new Date()); await finalise(c); })),
  resolveTie: guard(adminOnly("resolveTie", resolveTie)),
  electionStatus: wrapPublic((_p, c) => { const el = getElection(c.db); return { success: true, phase: el.phase, season: el.id }; }),
  tick, OUT,
};
