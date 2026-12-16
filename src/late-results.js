// Late results reminders (old Email Gateway LateResults.js): an event still "Not Started" LATE_AFTER_DAYS or more days after its date
// (its rescheduled date when it has a valid one) emails the class coordinator, again every LATE_EVERY_DAYS days until results are processed.
const E = require("./email");
const { audit } = require("./access");
const { sydney, startDaily } = require("./daily");

const TEMPLATE = "Late Submission";
const CC_ROLES = ["Race Coordinator", "President"];
const n = s => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const fill = (s, v) => String(s ?? "").replace(/[#$]\{([\w-]+)\}/g, (m, k) => (v[k] !== undefined ? v[k] : m));
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ymd = v => { const m = String(v ?? "").trim().match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : ""; };
const dayNo = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5;
const pretty = s => new Date(s + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });

const FALLBACK = { subject: "Results not yet submitted: #{event}", body: "<p>Hi #{coordinator},</p><p>Results for #{eventLink} (#{daysOverdue} days ago) have not been submitted yet. This is reminder #{reminderNo}.</p><p>Please submit them as soon as you can.</p>" };

function template(db) {
  const t = db.prepare("SELECT * FROM email_templates WHERE lower(trim(name)) = ?").get(n(TEMPLATE));
  if (!t) return { prefix: "", subject: FALLBACK.subject, cc: "", bcc: "", body: FALLBACK.body, sig: "" };
  const s = t.signature ? db.prepare("SELECT body FROM signatures WHERE signature_id = ?").get(t.signature) : null;
  return { prefix: String(t.subject_prefix || "").trim(), subject: String(t.default_subject || "").trim() || FALLBACK.subject, cc: t.default_cc || "", bcc: t.default_bcc || "", body: t.body || FALLBACK.body, sig: s ? "<br>" + s.body : "" };
}

function emailOf(db, name) {
  const m = db.prepare("SELECT email FROM members WHERE lower(trim(member_name)) = ? AND trim(coalesce(email,'')) <> ''").get(n(name));
  if (m) return String(m.email).trim();
  const c = db.prepare("SELECT email FROM committee WHERE lower(trim(member)) = ? AND trim(coalesce(email,'')) <> ''").get(n(name));
  return c ? String(c.email).trim() : "";
}

/** Sends (or, with dryRun, only lists) the reminders that are due today. Returns { sent, skipped, due:[...] }. */
async function checkLateResults(ctx, { dryRun = false, now = new Date() } = {}) {
  const { db, config } = ctx, today = sydney(now).day;
  const after = Number.isFinite(config.lateAfterDays) ? config.lateAfterDays : 2, every = Number.isFinite(config.lateEveryDays) ? config.lateEveryDays : 2;
  const from = ymd(config.lateFromDate);
  const tpl = template(db);
  const roleCc = CC_ROLES.map(r => { const c = db.prepare("SELECT email FROM committee WHERE lower(trim(role)) = ? AND trim(coalesce(email,'')) <> ''").get(n(r)); return c ? c.email.trim() : ""; }).filter(Boolean);
  const out = { sent: 0, skipped: 0, due: [] };
  for (const ev of db.prepare("SELECT * FROM events WHERE lower(trim(results)) = 'not started'").all()) {
    const orig = ymd(ev.date); if (!orig) continue;
    const evDate = ymd(ev.rescheduled_date) || orig;
    if (from && evDate < from) continue;
    const overdue = dayNo(today) - dayNo(evDate);
    if (overdue < after) continue;
    const cls = db.prepare("SELECT coordinator FROM classes WHERE lower(trim(class_name)) = ?").get(n(ev.class));
    const coord = cls ? String(cls.coordinator || "").trim() : "";
    if (!coord) { out.skipped++; continue; }
    const batchKey = "LATE-" + (String(ev.hex_key || "").trim() || orig.replace(/-/g, "") + "-" + ev.class + "-" + ev.start);
    const prior = db.prepare(`SELECT "key", date_sent FROM email_tracking WHERE batch_key = ? AND trim(coalesce(date_sent,'')) <> ''`).all(batchKey);
    if (prior.length) {
      const last = Math.max(...prior.map(p => { const d = sydney(new Date(p.date_sent)).day; return dayNo(d); }));
      if (dayNo(today) - last < every) continue;
    }
    const to = emailOf(db, coord);
    if (!to) { out.skipped++; continue; }
    const evName = [ev.class, ev.regatta_type, ev.round_no ? "Rd " + ev.round_no : ""].filter(Boolean).join(" ");
    const link = (config.publicUrl || "") + "/resultsManagement.html" + (ev.hex_key ? "?outstanding=" + encodeURIComponent(String(ev.hex_key).trim()) : "");
    const reminderNo = prior.length + 1, dateStr = pretty(evDate);
    const vars = { coordinator: coord, class: ev.class, event: evName, eventDate: dateStr, daysOverdue: overdue, reminderNo, link, eventLink: `<a href="${esc(link)}">${esc(evName)} – ${dateStr}</a>` };
    const subject = fill((tpl.prefix + " " + tpl.subject).trim(), vars), html = fill(tpl.body, vars) + tpl.sig;
    const cc = [...new Set(roleCc.concat(tpl.cc.split(/[,;]/)).map(s => s.trim()).filter(Boolean).filter(e => n(e) !== n(to)))].join(",");
    out.due.push({ event: evName, date: evDate, to, cc, reminderNo, subject });
    if (dryRun) continue;
    const key = `${batchKey}-R${reminderNo}-${require("crypto").randomUUID().slice(0, 8)}`;
    const r = (await E.deliver(ctx, { batchKey, subject, cc, bcc: tpl.bcc.trim(), recipients: [{ email: to, name: coord, key, resolvedBody: html }] }))[0];
    if (!r.ok) { out.skipped++; console.error(`late results: send failed for ${evName}: ${r.error}`); continue; }
    const stamp = new Date().toISOString(), note = `Late results reminder #${reminderNo} - ${evName} ${dateStr}`;
    db.prepare(`INSERT INTO email_tracking (batch_key, club, contact_name, contact_role, email_status, "key", date_sent, reminder_sent, comments, thread_id, recipient_email, open_count, reply_expected, subject, template, sent_by, cc, bcc)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?)`).run(batchKey, "SMMC", coord, "Class Coordinator", "Sent", key, stamp, "No", note, r.threadId || "", to, "No", subject, TEMPLATE, "system", cc, tpl.bcc.trim());
    for (const p of prior) db.prepare(`UPDATE email_tracking SET reminder_sent = 'Yes' WHERE "key" = ?`).run(p.key);
    db.prepare(`INSERT OR REPLACE INTO sent_emails (sent_id, "key", subject, to_addr, cc, scheduled, sent_at, body_html, template_id, recipient_count, bcc, reply_expected) VALUES (?,?,?,?,?,?,?,?,?,1,?,?)`)
      .run(key, key, subject, to, cc, "", stamp, html, TEMPLATE, tpl.bcc.trim(), "No");
    E.refreshDashboard(db, batchKey, "Late results: " + evName + " " + dateStr);
    audit(db, ctx.user || { email: "system" }, "email", "tracking", "Tracking", batchKey, "Late results reminder", "", `#${reminderNo} sent to ${to}`);
    out.sent++;
  }
  return out;
}

/** Once a day from LATE_HOUR (Sydney), when LATE_JOBS=1. */
function startLateJobs({ db, config, mail }) {
  if (!config.lateJobs) return () => {};
  return startDaily({ db }, "lateResults", config.lateHour, () => checkLateResults({ db, config, mail, user: { email: "system" } }).then(r => { if (r.sent) console.log(`late results: ${r.sent} reminder(s) sent`); }));
}
module.exports = { checkLateResults, startLateJobs, template };
