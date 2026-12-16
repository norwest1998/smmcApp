// Website contact form forwarding (old Email Gateway webQueryScraper.js): the mailbox is read for the website's form emails (Weebly), and each one
// is forwarded to every committee email address, once. Handled message ids are kept in web_queries, so nothing is forwarded twice.
const E = require("./email");
const { audit } = require("./access");
const { startDaily } = require("./daily");

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MAX_PER_RUN = 20;

const committeeEmails = db => [...new Set(db.prepare("SELECT email FROM committee WHERE instr(coalesce(email,''), '@') > 0").all().map(r => r.email.trim().toLowerCase()))];

/** read(since) returns [{ messageId, date, replyTo, from, subject, text }]; tests pass their own. */
async function runWebQueries(ctx, read = since => require("./imap").fetchForms(ctx.config, { since, from: ctx.config.webQueryFrom, subject: ctx.config.webQuerySubject }), { now = new Date() } = {}) {
  const { db } = ctx;
  const to = committeeEmails(db);
  if (!to.length) return { found: 0, forwarded: 0, message: "No committee email addresses." };
  const seen = new Set(db.prepare("SELECT message_id FROM web_queries").all().map(r => r.message_id));
  const fresh = (await read(new Date(now.getTime() - 14 * 864e5))).filter(m => m.messageId && !seen.has(m.messageId)).slice(0, MAX_PER_RUN);
  let forwarded = 0;
  for (const m of fresh) {
    const batchKey = "WQ-" + now.toISOString().replace(/\D/g, "").slice(0, 14) + "-" + require("crypto").randomUUID().slice(0, 4);
    const nameM = String(m.text || "").match(/(?:Name|Full Name|First Name)[:\s]+([^\r\n]+)/i);
    const subject = `Attention: Web Query - ${nameM ? nameM[1].trim() : "Enquirer"} / ${m.subject}`;
    const body = `<div style="font-family:Arial,sans-serif;font-size:13px;color:#111;"><strong>New Web Query Received:</strong><br><br>${esc(m.text).replace(/\r?\n/g, "<br>")}</div>`;
    const results = await E.deliver(ctx, { batchKey, subject, replyTo: m.replyTo || undefined, recipients: to.map(email => ({ email, name: email, resolvedBody: body })) });
    const ok = results.filter(r => r.ok);
    for (const r of ok) db.prepare(`INSERT INTO email_tracking (batch_key, club, contact_name, contact_role, email_status, "key", date_sent, thread_id, recipient_email, open_count, reply_expected, subject, sent_by)
      VALUES (?,?,?,?,?,?,?,?,?,0,'No',?,'system')`).run(batchKey, "SMMC", r.name, "Committee Member", "Sent", r.key, new Date().toISOString(), r.threadId || "", r.email, subject);
    if (!ok.length) continue;                       // nothing went out: leave it unrecorded so the next run tries again
    db.prepare("INSERT INTO web_queries (batch_key, received, reply_to, subject, body, message_id, forwarded_to) VALUES (?,?,?,?,?,?,?)")
      .run(batchKey, new Date(m.date).toISOString(), m.replyTo || m.from || "", m.subject, m.text, m.messageId, ok.map(r => r.email).join(", "));
    E.refreshDashboard(db, batchKey, "Web Query Notifications");
    audit(db, ctx.user || { email: "system" }, "email", "tracking", "WebQuery", batchKey, "Web Query Scraper", "", `Forwarded 1 web query email to ${ok.length} of ${results.length}`);
    forwarded++;
  }
  return { found: fresh.length, forwarded };
}

/** Once a day from WEBQUERY_HOUR (Sydney), when WEBQUERY_JOBS=1 and IMAP_HOST is set. */
function startWebQueryJobs({ db, config, mail }) {
  if (!config.webQueryJobs || !config.imapHost) return () => {};
  return startDaily({ db }, "webQuery", config.webQueryHour, () => runWebQueries({ db, config, mail, user: { email: "system" } }).then(r => { if (r.forwarded) console.log(`web queries: ${r.forwarded} forwarded`); }));
}
module.exports = { runWebQueries, startWebQueryJobs, committeeEmails };
