// Average score requests: members ask for an average score for an event they missed because they sailed elsewhere (a published mySailingResults event).
// A request arrives as Received/Pending; every 6 hours (AVG_JOBS) pending ones are checked against the published results of the other event,
// approved if the member is listed (name and sail number match), otherwise rejected, and the member is emailed from templates TMASRA001 / TMASRD001.
const { audit } = require("./access");
const ARYA_APPROVED = "TMASRA001", ARYA_DECLINED = "TMASRD001", DEFAULT_SIGNATURE = "TMUQJWSNDGMAC";

const ordinal = n => { n = Number(n); const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const key = s => String(s ?? "").replace(/[^A-Za-z ]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const ini = s => { const p = key(s).split(" "); return p[0].charAt(0) + " " + p[p.length - 1]; };   // "Graham Brown" / "G Brown" / "P. Morrish" -> "g brown"
const digits = s => String(s ?? "").replace(/\D/g, "").replace(/^0+/, "");

/** The results row for this member, or null: first initial + surname, and the sail number (also with a 1-9 prefix, as published results add one). */
function inResults(name, sail, rows) {
  const sails = [sail, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `${n}${sail}`)], want = ini(name);
  return rows.find(r => ini(r.compname) === want && sails.includes(digits(r.compsailno))) || null;
}

const fill = (s, vars) => String(s ?? "").replace(/#\{(\w+)\}/g, (m, k) => vars[k] ?? m);
function buildEmail(db, templateId, vars) {
  const t = db.prepare("SELECT * FROM email_templates WHERE template_id = ?").get(templateId);
  if (!t) throw new Error("Template not found: " + templateId);
  const sig = db.prepare("SELECT body FROM signatures WHERE signature_id = ?").get(t.signature || DEFAULT_SIGNATURE);
  return { cc: t.default_cc || undefined, bcc: t.default_bcc || undefined, subject: `${String(t.subject_prefix || "").trim()} ${fill(t.default_subject, vars)}`.trim(),
    html: fill(t.body, vars) + (sig ? sig.body : "") };
}

async function fetchResults(ctx, eventId) {
  const base = new URL(ctx.config.msrBaseUrl || "https://mysailingresults.com/api/v1").origin;
  try {
    const r = await (ctx.fetch || fetch)(`${base}/api/results/get_results.php?eventid=${encodeURIComponent(eventId)}`);
    if (r.status !== 200) return null;
    const p = JSON.parse(await r.text());
    return p.ok && Array.isArray(p.results) && p.results.length ? p.results : null;   // empty = not published yet
  } catch (_) { return null; }
}

/** Decides every Pending request it can. dryRun only reports. Returns one outcome per request. */
async function processPending(ctx, dryRun = false) {
  const { db } = ctx, out = [], cache = {};
  for (const r of db.prepare("SELECT * FROM avg_score_requests WHERE lower(trim(status)) = 'pending'").all()) {
    const id = String(r.conf_reg_id || "").trim(), name = String(r.member_name || "").trim();
    const sail = digits((db.prepare("SELECT sail_no FROM class_members WHERE trim(boat_id) = ?").get(String(r.boat_id || "").trim()) || {}).sail_no);
    const rec = (outcome, extra = {}) => out.push({ requestId: r.request_id, member: name, outcome, ...extra });
    if (!id) { rec("SKIPPED: no ConfRegID"); continue; }
    if (!sail) { rec("SKIPPED: no SailNo for BoatID"); continue; }
    if (!(id in cache)) cache[id] = await fetchResults(ctx, id);
    if (!cache[id]) { rec("SKIPPED: results not available"); continue; }
    const match = inResults(name, sail, cache[id]), approved = !!match;
    const vars = { member: name, eventDate: String(r.date || "").replace(/-/g, "/"), missedEvent: String(r.event_name || "").trim() || `${r.class} ${r.regatta_type}`,
      attendedEvent: r.conflicting_regatta, class: r.class, ...(match ? { place: ordinal(match.comppos) } : {}) };
    const mail = buildEmail(db, approved ? ARYA_APPROVED : ARYA_DECLINED, vars);
    if (dryRun) { rec(approved ? `WOULD APPROVE (matched ${match.compname} AUS${match.compsailno})` : "WOULD REJECT + EMAIL", { subject: mail.subject, to: r.member_email }); continue; }
    if (!ctx.mail) { rec("SKIPPED: email is not set up"); continue; }
    try { await ctx.mail.send({ to: r.member_email, ...mail }); }
    catch (e) { rec("SKIPPED: email failed: " + e.message); continue; }
    const now = new Date().toISOString();
    db.prepare("UPDATE avg_score_requests SET status = ?, rejected_reason = ?, decision_by = 'Auto', decision_date = ?, email_sent = ? WHERE request_id = ?")
      .run(approved ? "Approved" : "Rejected", approved ? r.rejected_reason : "Not listed in published results for " + r.conflicting_regatta, now, now, r.request_id);
    audit(db, ctx.user, "decision", "requests", "AvgScrReq", r.request_id, approved ? "Approved" : "Rejected", "Pending", approved ? "Approved" : "Rejected");
    rec(approved ? "APPROVED" : "REJECTED");
  }
  return out;
}

const tries = new Map();   // member email or "all" -> { n, since }: 5 requests per member and 100 in all per hour
function limited(email, now = Date.now()) {
  const hit = k => { const t = tries.get(k); if (!t || now - t.since > 3600e3) { tries.set(k, { n: 1, since: now }); return 1; } return ++t.n; };
  const mine = tries.get(email.toLowerCase()), all = tries.get("all");
  if ((mine && now - mine.since <= 3600e3 && mine.n >= 5) || (all && now - all.since <= 3600e3 && all.n >= 100)) return true;
  hit(email.toLowerCase()); hit("all");
  return false;
}

function startAvgJobs({ db, config, mail, intervalMs = 6 * 3600e3 }) {
  if (!config.avgJobs) return () => {};
  const run = () => processPending({ db, config, mail, user: { email: "system (average score requests)", role: "admin" } }).catch(e => console.warn("average score requests:", e.message));
  const id = setInterval(run, intervalMs); id.unref();
  return () => clearInterval(id);
}

module.exports = { inResults, ordinal, buildEmail, processPending, limited, startAvgJobs, _tries: tries };
