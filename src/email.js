// Email management: the one send path (page, scheduled sends, other server code), attachments, open tracking and the campaign dashboard.
// Sends use createMailer (SMTP). Drive files and uploads go through src/drive.js.
const crypto = require("crypto");
const { audit } = require("./access");

const MAX_ATTACH_BYTES = 20 * 1024 * 1024;
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBTAA7", "base64");
const uid = () => crypto.randomUUID();
const textOf = html => String(html || "").replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "");
const safeName = s => String(s || "Note").replace(/[\\/:*?"<>|\s]+/g, " ").trim() || "Note";
const isGoogle = m => String(m || "").startsWith("application/vnd.google-apps");

/** Attachments for one send: { files:[{name,mimeType,data b64}], driveIds:[id], notes:[{name,html}] } to nodemailer attachments. */
async function buildAttachments(ctx, spec) {
  spec = spec || {};
  const out = [];
  for (const f of spec.files || []) out.push({ filename: f.name, contentType: f.mimeType || "application/octet-stream", content: Buffer.from(f.data || "", "base64") });
  for (const id of spec.driveIds || []) {
    const meta = await ctx.drive.get(id);
    if (isGoogle(meta.mimeType)) out.push({ filename: safeName(meta.name).replace(/\.pdf$/i, "") + ".pdf", contentType: "application/pdf", content: await ctx.drive.exportFile(id, "application/pdf") });
    else out.push({ filename: meta.name, contentType: meta.mimeType || "application/octet-stream", content: await ctx.drive.download(id) });
  }
  for (const n of spec.notes || []) out.push({ filename: safeName(n.name) + ".html", contentType: "text/html", content: Buffer.from(String(n.html || ""), "utf8") });
  const total = out.reduce((t, a) => t + a.content.length, 0);
  if (total > MAX_ATTACH_BYTES) throw new Error(`Attachments total ${(total / 1048576).toFixed(1)} MB, over the 20 MB limit.`);
  return out;
}

/** Sends one email per recipient (own body, own tracking key); CC and BCC go on the first only. Returns one result per recipient. */
async function deliver(ctx, job) {
  const { config } = ctx, results = [];
  const list = (job.recipients || []).filter(r => r.email);
  for (let i = 0; i < list.length; i++) {
    const r = list[i], key = r.key || `${job.batchKey}-${uid().slice(0, 8)}`;
    let html = r.resolvedBody || job.body || "";
    if (config.publicUrl && !job.noPixel) html += `<img src="${config.publicUrl}/e/open?key=${encodeURIComponent(key)}&t=${Date.now()}" width="1" height="1" style="display:none" alt="">`;
    const msg = { to: r.email, subject: job.subject, html, text: textOf(html) };
    if (i === 0) { if (job.cc) msg.cc = job.cc; if (job.bcc) msg.bcc = job.bcc; }
    if (job.replyTo) msg.replyTo = job.replyTo;
    if (job.attachments && job.attachments.length) msg.attachments = job.attachments;
    msg.messageId = messageId(config, key);   // replies refer to this id, which is how reply checking finds them
    try { await ctx.mail.send(msg); results.push({ email: r.email, name: r.name, key, ok: true, threadId: msg.messageId }); }
    catch (e) { results.push({ email: r.email, name: r.name, key, ok: false, error: e.message }); }
  }
  return results;
}

const iso = () => new Date().toISOString();
const messageId = (config, key) => `<${key}@${(config && config.mailDomain) || "smmc.local"}>`;
const by = ctx => (ctx.user && ctx.user.email) || "system";

function sendNow(ctx, p) {
  return (async () => {
    const attachments = await buildAttachments(ctx, p.attachments);   // fails before anything is sent
    const results = await deliver(ctx, { ...p, attachments, noPixel: !!p.test, subject: (p.test ? "[TEST] " : "") + p.subject });
    if (!p.test) audit(ctx.db, ctx.user, "email", "tracking", "Sent", p.batchKey || "", `${p.subject} to ${results.filter(r => r.ok).length} of ${results.length}`, "", "");
    return { success: true, results };
  })();
}

/** Keeps a scheduled send (Drafts row, Status Scheduled) for runDue to send when its time comes. */
function createScheduled(ctx, p) {
  const { draftId, scheduledAt } = p;
  if (!draftId || !scheduledAt) return { success: false, error: "draftId and scheduledAt are required." };
  const at = new Date(scheduledAt);
  if (isNaN(at) || at <= new Date()) return { success: false, error: "scheduledAt must be a valid future date/time." };
  const body = JSON.stringify({ html: p.body, recipients: p.recipients || [], attachments: p.attachments || {}, replyExpected: !!p.replyExpected, resendOf: p.resendOf || "" });
  ctx.db.prepare(`INSERT OR REPLACE INTO email_drafts (draft_id, "key", subject, to_addr, cc, bcc, body, template_id, signature_id, scheduled, saved_at, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(draftId, p.key || "", p.subject || "", p.to || "", p.cc || "", p.bcc || "", body, p.templateId || "", "", at.toISOString(), iso(), "Scheduled");
  audit(ctx.db, ctx.user, "email", "tracking", "Drafts", draftId, `scheduled ${at.toISOString()}`, "", "");
  return { success: true, draftId, scheduledAt: at.toISOString() };
}

function cancelScheduled(ctx, draftId) {
  if (!draftId) return { success: false, error: "draftId required." };
  const row = ctx.db.prepare("SELECT * FROM email_drafts WHERE draft_id = ?").get(draftId);
  if (row) {
    try { for (const r of JSON.parse(row.body).recipients || []) if (r.key) ctx.db.prepare(`UPDATE email_tracking SET email_status = 'Cancelled' WHERE "key" = ?`).run(r.key); } catch (_) {}
    ctx.db.prepare("DELETE FROM email_drafts WHERE draft_id = ?").run(draftId);
    audit(ctx.db, ctx.user, "email", "tracking", "Drafts", draftId, "cancelled", "", "");
  }
  return { success: true, triggerDeleted: !!row };
}

async function sendDraft(ctx, d) {
  let parsed; try { parsed = JSON.parse(d.body); } catch (_) { parsed = { html: d.body, recipients: [] }; }
  const recipients = parsed.recipients && parsed.recipients.length ? parsed.recipients
    : String(d.to_addr || "").split(",").map(e => ({ email: e.trim(), name: e.trim(), resolvedBody: parsed.html || "" })).filter(r => r.email);
  const attachments = await buildAttachments(ctx, parsed.attachments);
  const results = await deliver(ctx, { batchKey: d.draft_id, subject: d.subject, cc: d.cc, bcc: d.bcc, recipients, attachments });
  const now = iso();
  for (const x of results) ctx.db.prepare(`UPDATE email_tracking SET email_status = ?, date_sent = ?, thread_id = ?, comments = ? WHERE "key" = ?`)
    .run(x.ok ? "Sent" : "Failed", now, x.threadId || "", x.ok ? "" : x.error, x.key);
  if (!results.some(x => x.ok)) throw new Error(results.length ? results[0].error || "No emails were sent." : "No recipients.");
  ctx.db.prepare(`INSERT OR REPLACE INTO sent_emails (sent_id, "key", subject, to_addr, cc, scheduled, sent_at, body_html, template_id, recipient_count, bcc, attachments, reply_expected, resend_of)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(d.draft_id, d.key, d.subject, d.to_addr, d.cc, d.scheduled, now, parsed.html || "", d.template_id || "", results.length,
    d.bcc || "", JSON.stringify((parsed.attachments && parsed.attachments.items) || []), parsed.replyExpected ? "Yes" : "No", parsed.resendOf || "");
  ctx.db.prepare("DELETE FROM email_drafts WHERE draft_id = ?").run(d.draft_id);
  refreshDashboard(ctx.db, d.draft_id, d.subject);
  return results;
}

/** Sends every scheduled draft that is due. A draft is claimed first so a second run cannot send it twice. */
async function runDue(ctx, now = new Date()) {
  const due = ctx.db.prepare("SELECT * FROM email_drafts WHERE status = 'Scheduled'").all().filter(d => { const t = new Date(d.scheduled); return !isNaN(t) && t <= now; });
  let sent = 0;
  for (const d of due) {
    if (ctx.db.prepare("UPDATE email_drafts SET status = 'Sending' WHERE draft_id = ? AND status = 'Scheduled'").run(d.draft_id).changes !== 1) continue;
    try { await sendDraft(ctx, d); sent++; }
    catch (e) { ctx.db.prepare("UPDATE email_drafts SET status = ? WHERE draft_id = ?").run("Failed: " + e.message, d.draft_id); }
  }
  return sent;
}

const pct = (n, d) => (d ? Math.round((n / d) * 100) + "%" : "0%");

/** One Dashboard row per campaign (batch key), worked out from its Tracking rows. */
function refreshDashboard(db, batchKey, title) {
  const rows = db.prepare("SELECT * FROM email_tracking WHERE batch_key = ?").all(batchKey);
  const sent = rows.filter(r => r.email_status && r.email_status !== "Scheduled" && r.email_status !== "Cancelled" && r.email_status !== "Failed");
  const updated = rows.filter(r => r.email_status === "Updated"), replied = rows.filter(r => r.email_response);
  const responded = rows.filter(r => r.email_status === "Updated" || r.email_response || r.date_updated);
  const opened = rows.filter(r => r.date_opened);
  const days = responded.map(r => Number(r.response_days)).filter(Number.isFinite);
  const last = responded.map(r => r.date_updated).filter(Boolean).sort().pop() || "";
  const old = db.prepare("SELECT communication_title, date_sent FROM email_dashboard WHERE \"key\" = ?").get(batchKey);
  db.prepare(`INSERT OR REPLACE INTO email_dashboard ("key", communication_title, date_sent, requests_sent, responded, update_responses, email_responses, pct_response,
      updates_made, responses_with_updates, quickest_response, average_response, last_response, avg_response_days, emails_opened, pct_opened)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(batchKey, title || (old && old.communication_title) || batchKey, (old && old.date_sent) || iso(), String(sent.length),
    String(responded.length), String(updated.length), String(replied.length), pct(responded.length, sent.length), String(updated.length), String(responded.filter(r => r.email_status === "Updated").length),
    days.length ? String(Math.min(...days)) : "", days.length ? (days.reduce((a, b) => a + b, 0) / days.length).toFixed(1) : "", last,
    days.length ? (days.reduce((a, b) => a + b, 0) / days.length).toFixed(1) : "", String(opened.length), pct(opened.length, sent.length));
}

/** The pixel in a sent email asks for this key; counts the open. */
function recordOpen(db, key) {
  if (!key) return false;
  const r = db.prepare(`UPDATE email_tracking SET date_opened = COALESCE(date_opened, ?), open_count = COALESCE(open_count, 0) + 1 WHERE "key" = ?`).run(iso(), String(key));
  return r.changes > 0;
}

/** Drive folder for attachments kept for drafts and scheduled sends: EMAIL_ATTACH_FOLDER_ID, else a folder made once and remembered. */
async function attachFolder(ctx) {
  if (ctx.config.emailAttachFolderId) return ctx.config.emailAttachFolderId;
  const s = ctx.db.prepare("SELECT value FROM settings WHERE key = 'email.attachFolder'").get();
  if (s && s.value) return s.value;
  const f = await ctx.drive.createFolder(null, "SMMC Email Attachments");
  ctx.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('email.attachFolder', ?)").run(f.id);
  return f.id;
}

async function stash(ctx, spec) {
  spec = spec || {};
  const folder = await attachFolder(ctx), saved = [];
  for (const f of spec.files || []) {
    const data = Buffer.from(f.data || "", "base64"), r = await ctx.drive.upload(folder, { name: f.name, mimeType: f.mimeType || "application/octet-stream", data });
    saved.push({ id: r.id, name: r.name || f.name, size: data.length });
  }
  for (const n of spec.notes || []) {
    const data = Buffer.from(String(n.html || ""), "utf8"), name = safeName(n.name) + ".html", r = await ctx.drive.upload(folder, { name, mimeType: "text/html", data });
    saved.push({ id: r.id, name: r.name || name, size: data.length });
  }
  return saved;
}

async function resolveFile(ctx, link) {
  const m = String(link || "").match(/[-\w]{25,}/);
  if (!m) throw new Error("That does not look like a Drive file link or ID.");
  let f; try { f = await ctx.drive.get(m[0]); } catch (e) { throw new Error("Can't open that file. Share it with the smmcApp Google account (the service account)."); }
  const google = isGoogle(f.mimeType);
  return { id: f.id, name: f.name + (google ? " (as PDF)" : ""), size: google ? 0 : Number(f.size) || 0, url: f.webViewLink || "" };
}

function startEmailJobs({ db, config, mail }) {
  if (!config.emailJobs) return () => {};
  const ctx = { db, config, mail, user: { email: "system", role: "admin", name: "Scheduled email" }, drive: require("./drive").drive };
  let busy = false;
  const t = setInterval(async () => { if (busy) return; busy = true; try { await runDue(ctx); } catch (e) { console.error("scheduled email:", e.message); } busy = false; }, 60000);
  t.unref();
  return () => clearInterval(t);
}

module.exports = { GIF, messageId, buildAttachments, deliver, sendNow, createScheduled, cancelScheduled, runDue, refreshDashboard, recordOpen, stash, resolveFile, attachFolder, startEmailJobs };
