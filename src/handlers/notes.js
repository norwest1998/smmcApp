// Notes page actions that are not plain sheet reads/writes (those go through the data layer): Drive file search, export a note to a Google Sheet,
// and the "action assigned" emails. Note and action rows live in tables notes and actions (domain "notes").
const { checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: "Error: " + (e.message || e) });
const drive = ctx => ctx.drive || require("../drive").drive;
const esc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmtDate = d => {
  if (!d) return "—";
  const dt = new Date(d);
  return isNaN(dt) ? String(d) : dt.toLocaleDateString("en-AU", { day: "2-digit", month: "short", year: "numeric" });
};
const csv = rows => rows.map(r => r.map(v => { v = String(v ?? ""); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(",")).join("\r\n");

/** Files by name from Drive, for attaching links to a note. */
async function drivesearch(p, ctx) {
  try {
    checkAccess(ctx.db, ctx.user, "notes", "Notes", "r");
    const text = String(p.q || "").trim();
    if (!text) return { files: [] };
    const files = await drive(ctx).search(text, 20);
    return { files: files.map(f => ({ id: f.id, name: f.name, url: f.webViewLink || "", mimeType: f.mimeType, modifiedTime: f.modifiedTime })) };
  } catch (e) { return fail(e); }
}

/** One Google Sheet with the note's fields, then its actions below (Drive converts the CSV). */
async function exportNoteSheet(p, ctx) {
  try {
    checkAccess(ctx.db, ctx.user, "notes", "Notes", "r");
    const id = String(p.noteId || "").trim();
    if (!id) throw new Error("Missing noteId");
    const n = ctx.db.prepare("SELECT * FROM notes WHERE note_id = ?").get(id);
    if (!n) throw new Error("Note not found");
    const acts = ctx.db.prepare("SELECT * FROM actions WHERE note_id = ? ORDER BY rowid").all(id);
    const rows = [["Field", "Value"], ["Note ID", n.note_id], ["Date", n.date], ["Topic", n.topic], ["Sub Topic", n.subtopic], ["Note", n.note], ["Attachments", n.attachments],
      ["Copy In", n.copy_in], ["Created", n.created_at], ["Updated", n.last_updated], [], ["ActionID", "Action", "By Date", "By Member", "By Member Email", "Status"],
      ...acts.map(a => [a.action_id, a.action, a.by_date, a.by_member, a.by_member_email, a.status])];
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    const f = await drive(ctx).upload(String(p.folderId || ctx.config.notesExportFolderId || "") || null,
      { name: `Note - ${n.topic || "Untitled"} - ${stamp}`, mimeType: "text/csv", data: Buffer.from("﻿" + csv(rows), "utf8"), convertTo: "application/vnd.google-apps.spreadsheet" });
    audit(ctx.db, ctx.user, "export", "notes", "Notes", id, "Exported to Google Sheet", "", f.id);
    return { success: true, spreadsheetId: f.id, url: f.webViewLink || `https://docs.google.com/spreadsheets/d/${f.id}/edit` };
  } catch (e) { return fail(e); }
}

function actionEmail(r, { topic, date, noteLink }) {
  const rowsHtml = (r.actions || []).map(a => `<tr style="border-bottom:1px solid #e0e0e0;"><td style="padding:8px 12px;">${esc(a.action)}</td><td style="padding:8px 12px;white-space:nowrap;">${esc(fmtDate(a.byDate))}</td></tr>`).join("");
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;color:#1a1a2e;">
<div style="background:#1a3a4a;padding:20px 24px;border-radius:10px 10px 0 0;"><h2 style="color:#ffffff;margin:0;font-size:18px;">Sydney Maritime Modellers Club</h2><p style="color:#a0b8c8;margin:4px 0 0;font-size:13px;">Action assigned to you</p></div>
<div style="background:#f8f9fa;padding:24px;border-radius:0 0 10px 10px;"><p style="margin:0 0 16px;">Hi ${esc(r.name)},</p>
<p style="margin:0 0 16px;">You have been assigned the following action(s) on a note recorded ${esc(fmtDate(date))}:</p>
<div style="background:#ffffff;border:1px solid #dee2e6;border-radius:8px;overflow:hidden;margin-bottom:20px;"><div style="background:#e8f0f5;padding:10px 12px;font-weight:600;font-size:13px;">Note: ${esc(topic)}</div>
<table style="width:100%;border-collapse:collapse;font-size:13px;"><thead><tr style="background:#f1f3f5;"><th style="padding:8px 12px;text-align:left;">Action</th><th style="padding:8px 12px;text-align:left;">Due By</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
<p style="margin:0 0 20px;font-size:13px;color:#555;">Please review and complete your actions by the due dates above.</p>
<a href="${esc(noteLink)}" style="display:inline-block;background:#1a3a4a;color:#ffffff;padding:10px 20px;border-radius:6px;text-decoration:none;font-size:13px;font-weight:600;">View Full Note</a>
<p style="margin:24px 0 0;font-size:11px;color:#888;">This is an automated notification from the SMMC Admin Portal. Do not reply to this email.</p></div></div>`;
  const text = `Hi ${r.name || ""},\n\nYou have been assigned action(s) on the note "${topic}" dated ${fmtDate(date)}.\n\n` +
    (r.actions || []).map(a => `- ${a.action} - due ${fmtDate(a.byDate)}`).join("\n") + `\n\nView note: ${noteLink}\n\nSMMC Admin Portal`;
  return { subject: `[SMMC] Action assigned - ${topic} (${fmtDate(date)})`, html, text };
}

async function sendActionEmails(p, ctx) {
  try {
    checkAccess(ctx.db, ctx.user, "notes", "Actions", "w");
    const list = (p.recipients || []).filter(r => r.email);
    if (!list.length) return { sent: 0, errors: [] };
    if (!ctx.mail) throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env");
    let sent = 0; const errors = [];
    for (const r of list) {
      try {
        await ctx.mail.send({ to: r.email, ...actionEmail(r, p) });
        audit(ctx.db, ctx.user, "email", "notes", "Actions", p.noteId || "", `Action sent to ${r.name || r.email}`, "", "Action email sent");
        sent++;
      } catch (e) {
        audit(ctx.db, ctx.user, "email", "notes", "Actions", p.noteId || "", `Action send to ${r.name || r.email}`, "", "Error: " + e.message, "Failed");
        errors.push({ email: r.email, error: e.message });
      }
    }
    return { sent, errors };
  } catch (e) { return fail(e); }
}

module.exports = { drivesearch, exportNoteSheet, sendActionEmails };
