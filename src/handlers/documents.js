// Document Management back-end: the club's documents live in a Google Drive folder tree (DOCS_FOLDER_ID); the Documents and DocumentVersions tables hold their register.
// Actions: listChildren, listRecursive, fileMeta, archiveFile, updateFile, uploadNew (folder "documents"), syncDocs, sendReviewNotification.
const crypto = require("crypto");
const { checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: "Error: " + (e.message || e) });
const drive = ctx => ctx.drive || require("../drive").drive;
const GOOGLE = "application/vnd.google-apps.";
const FOLDER = GOOGLE + "folder";
const SYNC_KEYWORD = "drive-sync";
const newId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 16);
const safeCell = v => (typeof v === "string" && /^[=+\-@]/.test(v)) ? "'" + v : v;
const wrap = (level, fn) => async (p, ctx) => {
  try {
    checkAccess(ctx.db, ctx.user, "documents", "Documents", level);
    return await fn(p, { ...ctx, drive: drive(ctx) });
  } catch (e) { return fail(e); }
};

/** True when the Drive id is the documents folder or somewhere under it (walks up to 12 parents). */
async function inDocsRoot(ctx, id) {
  let cur = id;
  for (let i = 0; i < 12 && cur; i++) {
    if (cur === ctx.config.docsFolderId) return true;
    cur = ((await ctx.drive.get(cur, "id,parents")).parents || [])[0];
  }
  return false;
}
async function assertInDocs(ctx, id) {
  if (!/^[\w-]{10,}$/.test(String(id)) || !(await inDocsRoot(ctx, id))) throw new Error("Forbidden");
}

const listChildren = wrap("r", async (p, ctx) => {
  await assertInDocs(ctx, p.folderId);
  const files = await ctx.drive.list(p.folderId);
  return { files: files.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType, webViewLink: f.webViewLink })) };
});

const listRecursive = wrap("r", async (p, ctx) => {
  const root = p.folderId || ctx.config.docsFolderId;
  await assertInDocs(ctx, root);
  const files = await ctx.drive.tree(root);
  return { files: files.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType, webViewLink: f.link, category: f.category })) };
});

const fileMeta = wrap("r", async (p, ctx) => {
  await assertInDocs(ctx, p.fileId);
  return await ctx.drive.get(p.fileId, "id,name,mimeType,size,createdTime,modifiedTime,webViewLink,parents,description,version,lastModifyingUser(displayName,emailAddress),owners(displayName,emailAddress)");
});

/** Moves a document into the top-level Archive folder (made if missing). */
const archiveFile = wrap("w", async (p, ctx) => {
  await assertInDocs(ctx, p.fileId);
  const root = ctx.config.docsFolderId;
  let arch = (await ctx.drive.list(root, { mime: FOLDER, nameContains: "Archive" })).find(f => f.name === "Archive");
  if (!arch) arch = await ctx.drive.createFolder(root, "Archive");
  const prev = ((await ctx.drive.get(p.fileId, "id,parents")).parents || []).join(",");
  await ctx.drive.update(p.fileId, { addParents: arch.id, removeParents: prev });
  audit(ctx.db, ctx.user, "archive", "documents", "Documents", p.fileId, "Moved to Archive", "", "");
  return { success: true, archiveId: arch.id };
});

/** Replaces a file's bytes as they are (Google Docs, Sheets and Slides cannot be replaced by upload). */
const updateFile = wrap("w", async (p, ctx) => {
  if (!p.fileId || !p.data) return { success: false, error: "Error: fileId and data required" };
  await assertInDocs(ctx, p.fileId);
  const meta = await ctx.drive.get(p.fileId, "id,name,mimeType");
  if (String(meta.mimeType).startsWith(GOOGLE)) return { success: false, error: "Error: Google Docs/Sheets/Slides can't be replaced by upload. Edit it in Drive instead." };
  const r = await ctx.drive.updateContent(p.fileId, { mimeType: p.mimeType || meta.mimeType, data: Buffer.from(String(p.data), "base64") });
  audit(ctx.db, ctx.user, "upload", "documents", "Documents", p.fileId, "File replaced", "", "");
  return { id: r.id || p.fileId, name: r.name || meta.name, mimeType: r.mimeType || meta.mimeType };
});

const uploadDocument = wrap("w", async (p, ctx) => {
  if (!p.name || !p.data) return { success: false, error: "Error: name and data required" };
  const name = String(p.name).replace(/[\\/:*?"<>|]/g, "_").slice(0, 200);
  const f = await ctx.drive.upload(ctx.config.docsFolderId, { name, mimeType: p.mimeType || "application/octet-stream", data: Buffer.from(String(p.data), "base64"),
    description: (String(p.description || "").trim().slice(0, 200) + " Event: " + String(p.id || "").trim()).trim() });
  audit(ctx.db, ctx.user, "upload", "documents", "Documents", f.id, name, "", "");
  return { fileId: f.id, link: f.webViewLink || "" };
});

/** Sync All Drive Files: new files become Draft rows (with a version), renamed or moved auto-synced rows follow Drive, files gone from Drive are flagged Missing. */
const syncDocs = wrap("w", async (p, ctx) => {
  checkAccess(ctx.db, ctx.user, "documents", "DocumentVersions", "w");
  const { db } = ctx, files = await ctx.drive.tree(ctx.config.docsFolderId);
  const docs = db.prepare("SELECT * FROM documents").all(), byFile = new Map();
  for (const d of docs) if (String(d.drive_file_id || "").trim()) byFile.set(String(d.drive_file_id).trim(), d);
  const inDrive = new Set(files.map(f => f.id)), who = ctx.user.name || ctx.user.email, now = new Date().toISOString();
  let added = 0; const updated = [], missing = [];
  db.transaction(() => {
    const set = (d, col, value, field) => {
      if (String(d[col] ?? "") === String(value ?? "")) return false;
      db.prepare(`UPDATE documents SET "${col}" = ? WHERE row_id = ?`).run(value, d.row_id);
      audit(db, ctx.user, "update", "documents", "Documents", d.row_id, field, d[col], value);
      d[col] = value; return true;
    };
    for (const f of files) {
      const d = byFile.get(f.id);
      if (!d) {
        if (f.archived) continue;   // never import straight into the archive
        const rowId = newId(), verId = newId();
        db.prepare(`INSERT INTO documents (row_id, title, category, keywords, drive_file_id, drive_link, version, status, owner, last_modified_by, last_modified_date)
          VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(rowId, safeCell(f.name), safeCell(f.category), SYNC_KEYWORD, f.id, f.link || "", "1", "Draft", who, who, now);
        db.prepare("INSERT INTO document_versions (row_id, doc_id, version, drive_file_id, drive_link, changed_by, changed_date, notes) VALUES (?,?,?,?,?,?,?,?)")
          .run(verId, rowId, "1", f.id, f.link || "", who, now, "Auto-synced from Google Drive");
        audit(db, ctx.user, "append", "documents", "Documents", rowId, f.name, "", "");
        added++; continue;
      }
      let changed = set(d, "drive_status", "", "DriveStatus");
      changed = set(d, "drive_link", f.link || "", "DriveLink") || changed;
      if (!f.archived && String(d.keywords || "").includes(SYNC_KEYWORD)) {   // Title and Category follow Drive only on rows this sync made
        changed = set(d, "title", safeCell(f.name), "Title") || changed;
        changed = set(d, "category", safeCell(f.category), "Category") || changed;
      }
      if (changed) updated.push(f.name);
    }
    for (const d of docs) {
      const id = String(d.drive_file_id || "").trim();
      if (!id || inDrive.has(id)) continue;
      if (set(d, "drive_status", "Missing", "DriveStatus")) { /* newly flagged */ }
      missing.push(String(d.title || id));
    }
  })();
  return { success: true, scanned: files.length, added, updated: updated.length, missing, flagged: true };
});

/** Emails the committee that a document was set to Open for Review. */
const sendReviewNotification = wrap("w", async (p, ctx) => {
  if (!ctx.mail) throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env");
  const now = new Date().toISOString().slice(0, 10);
  const emails = [...new Set(ctx.db.prepare("SELECT email, end_of_term FROM committee WHERE trim(coalesce(email,'')) <> ''").all()
    .filter(r => !r.end_of_term || String(r.end_of_term).slice(0, 10) >= now).map(r => r.email.trim()))];
  const to = emails.length ? emails : [ctx.config.club.email || ctx.config.secretaryEmail].filter(Boolean);
  if (!to.length) return { status: "warning", message: "No committee email recipients found." };
  const text = `Hello Committee Member,\n\nA document has been set to 'Open for Review' by ${p.uploader}.\n\n- Title: ${p.docTitle}\n- Category: ${p.category}\n- Version: v${p.version}\n- Document Link: ${p.docLink}\n\n` +
    `Please open the link above to review the document.\n\nRegards,\nSydney Maritime Modellers Club Console`;
  await ctx.mail.send({ to: to.join(","), subject: "Document Open for Review: " + p.docTitle, text });
  audit(ctx.db, ctx.user, "email", "documents", "Documents", p.docTitle || "", `Review notification to ${to.length}`, "", "");
  return { status: "success", success: true, sent: to.length };
});

module.exports = { listChildren, listRecursive, fileMeta, archiveFile, updateFile, uploadDocument, syncDocs, sendReviewNotification };
