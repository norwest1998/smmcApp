// Email gateway actions (the old Email Gateway web app) and template/signature storage (the old Email Templates web app).
const E = require("../email");
const { checkAccess } = require("../access");

const fail = e => ({ success: false, error: "Error: " + (e.message || e) });
const drive = ctx => ctx.drive || require("../drive").drive;
const run = (fn, level = "w") => async (p, ctx) => {
  try {
    ctx = { ...ctx, drive: drive(ctx) };
    if (ctx.user) checkAccess(ctx.db, ctx.user, "tracking", "Tracking", level);
    if (!ctx.mail && level === "w") throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env");
    return await fn(p, ctx);
  } catch (e) { return fail(e); }
};

const sendNow = run((p, ctx) => E.sendNow(ctx, p));
const createScheduledTrigger = run((p, ctx) => E.createScheduled(ctx, p));
const cancelScheduledTrigger = run((p, ctx) => E.cancelScheduled(ctx, p.draftId));
const stashAttachments = run(async (p, ctx) => ({ success: true, files: await E.stash(ctx, p.attachments) }));
const resolveDriveFile = run(async (p, ctx) => ({ success: true, file: await E.resolveFile(ctx, p.link) }));
const refreshDashboard = run((p, ctx) => { E.refreshDashboard(ctx.db, p.batchKey, p.title); return { success: true }; });
const fetchEmail = run((p, ctx) => {
  if (!["Tracking", "Dashboard", "Drafts", "Sent"].includes(p.sheet)) throw new Error("Forbidden");
  return require("./data").fetch({ domain: "tracking", sheet: p.sheet }, ctx);
}, "r");
const checkReplies = async (p, ctx) => {
  try {
    checkAccess(ctx.db, ctx.user, "tracking", "Tracking", "w");
    return { success: true, ...(await require("../replies").checkReplies(ctx, ctx.readMail)) };   // readMail: tests pass their own mailbox reader
  } catch (e) { return fail(e); }
};

/** Server-to-server send for other SMMC code, authorised by INTERNAL_KEY (no signed-in user). */
const svcSend = async (p, ctx) => {
  try {
    if (!require("../auth").callerOk(p, ctx.config)) return { success: false, code: "AUTH", error: "Unauthorized" };
    ctx = { ...ctx, drive: drive(ctx), user: ctx.user || { email: "system", role: "admin", name: "Service" } };
    const recipients = (p.recipients || []).filter(r => r.email).map(r => ({ ...r, key: r.key || require("crypto").randomUUID() }));
    for (const r of recipients) ctx.db.prepare(`INSERT INTO email_tracking (batch_key, contact_name, email_status, "key", date_sent, recipient_email, open_count) VALUES (?,?,?,?,?,?,0)`)
      .run(p.batchKey, r.name || "", "Sent", r.key, new Date().toISOString(), r.email);
    const out = await E.sendNow(ctx, { ...p, recipients });
    E.refreshDashboard(ctx.db, p.batchKey, p.title);
    return out;
  } catch (e) { return fail(e); }
};
svcSend.public = true;   // checks the internal key itself

/** Templates and signatures: Home sends the old Templates web app calls ({action: fetch|append|update|delete, sheet, key, data, id}). */
function templates(body, ctx) {
  const data = require("./data");
  if (!["EmailTemplates", "Signatures"].includes(body.sheet)) return { success: false, error: "Unknown sheet: " + body.sheet };
  const base = { domain: "email", sheet: body.sheet };
  const now = new Date().toISOString();
  switch (body.action) {
    case "fetch": return data.fetch(base, ctx);
    case "append": return data.append({ ...base, rowData: { CreatedAt: now, UpdatedAt: now, ...body.data } }, ctx);
    case "update": return data.update({ ...base, hexKey: (body.data || {})[body.key], updates: { ...body.data, UpdatedAt: now } }, ctx);
    case "delete": return data.delete({ ...base, hexKey: body.id }, ctx);
    default: return { success: false, error: "Unknown action: " + body.action };
  }
}

module.exports = { sendNow, createScheduledTrigger, cancelScheduledTrigger, stashAttachments, resolveDriveFile, refreshDashboard, fetchEmail, checkReplies, svcSend, templates };
