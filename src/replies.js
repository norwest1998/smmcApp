// Reply checking: an email sent with "reply expected" carries a Message-ID made from its tracking key; a message in the reply mailbox that
// refers to that id (In-Reply-To or References) marks the recipient Responded, with the days and time taken.
const { audit } = require("./access");
const E = require("./email");

const norm = s => String(s || "").trim().toLowerCase();
const stampDay = d => d.toISOString();

/** Checks every recipient still waiting for a reply. read(since) returns the mailbox messages; tests pass their own. */
async function checkReplies(ctx, read = since => require("./imap").fetchSince(ctx.config, since)) {
  const { db, config } = ctx;
  const waiting = db.prepare(`SELECT * FROM email_tracking WHERE lower(trim(coalesce(reply_expected,''))) = 'yes' AND coalesce(email_status,'') <> 'Responded'
    AND trim(coalesce(date_sent,'')) <> '' AND trim(coalesce("key",'')) <> ''`).all();
  if (!waiting.length) return { checked: 0, responded: 0 };
  const oldest = waiting.map(r => new Date(r.date_sent)).filter(d => !isNaN(d)).sort((a, b) => a - b)[0] || new Date(Date.now() - 30 * 864e5);
  const messages = await read(new Date(oldest.getTime() - 864e5));
  const me = norm(config.imapUser);
  const byRef = new Map();
  for (const m of messages) if (m.from !== me) for (const r of m.refs || []) (byRef.get(r) || byRef.set(r, []).get(r)).push(m);
  const touched = new Set();
  let responded = 0;
  for (const r of waiting) {
    const sentAt = new Date(r.date_sent), hit = (byRef.get(E.messageId(config, r.key)) || []).filter(m => !isNaN(sentAt) ? m.date >= sentAt : true).sort((a, b) => a.date - b.date)[0];
    if (!hit) continue;
    const days = Math.round(((hit.date - sentAt) / 864e5) * 10) / 10;
    db.prepare(`UPDATE email_tracking SET email_status = 'Responded', date_updated = ?, response_days = ?, response_time = ?, email_response = ? WHERE _id = ?`)
      .run(stampDay(hit.date), isNaN(days) ? "" : String(days), hit.date.toISOString().replace("T", " ").slice(0, 16), stampDay(hit.date), r._id);
    audit(db, ctx.user || { email: "system" }, "email", "tracking", "Tracking", r.key, "Email Status", r.email_status, "Responded");
    touched.add(r.batch_key); responded++;
  }
  for (const b of touched) E.refreshDashboard(db, b);
  return { checked: waiting.length, responded };
}

/** Checks for replies now and then every 30 minutes (IMAP_JOBS=1 and IMAP_HOST set). */
function startReplyJobs({ db, config }) {
  if (!config.imapJobs || !config.imapHost) return () => {};
  const t = setInterval(() => { checkReplies({ db, config, user: { email: "system" } }).catch(e => console.error("replies:", e.message)); }, 30 * 60e3);
  t.unref && t.unref();
  return () => clearInterval(t);
}
module.exports = { checkReplies, startReplyJobs };
