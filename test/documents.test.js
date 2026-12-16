const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const D = require("../src/handlers/documents");
const forward = require("../src/handlers/forward");
const { createDrive } = require("../src/drive");

const ROOT = "ROOTFOLDER123456";
// A small fake Drive: id -> { name, mimeType, parents, link }
function fakeDrive(files, log = []) {
  return createDrive(async o => {
    log.push(o);
    const m = o.url.match(/files\/([^/?]+)/);
    if (m && o.method === "GET" && !/\/files$/.test(o.url)) { const f = files[m[1]]; if (!f) throw new Error("404"); return { id: m[1], ...f }; }
    if (o.method === "GET") {   // list
      const q = o.params.q; const ids = [...q.matchAll(/'([^']+)' in parents/g)].map(x => x[1]);
      let out = Object.entries(files).filter(([, f]) => (f.parents || []).some(p => ids.includes(p))).map(([id, f]) => ({ id, ...f }));
      const n = q.match(/name contains '([^']+)'/); if (n) out = out.filter(f => f.name.includes(n[1]));
      const mt = q.match(/mimeType = '([^']+)'/); if (mt) out = out.filter(f => f.mimeType === mt[1]);
      return { files: out };
    }
    if (o.method === "PATCH" && /upload/.test(o.url)) return { id: m[1], name: files[m[1]].name, mimeType: o.headers["Content-Type"] };
    if (o.method === "PATCH") { const f = files[m[1]]; if (o.params.addParents) f.parents = [o.params.addParents]; return { id: m[1], ...f }; }
    if (o.method === "POST" && /upload/.test(o.url)) { files.NEW1 = { name: "up.pdf", mimeType: "application/pdf", parents: [ROOT] }; return { id: "NEW1", webViewLink: "https://drive/NEW1" }; }
    if (o.method === "POST") { files.ARCH = { name: o.data.name, mimeType: o.data.mimeType, parents: [ROOT] }; return { id: "ARCH" }; }
    return {};
  });
}
function world() {
  const files = {
    SUB1111111111: { name: "Policies", mimeType: "application/vnd.google-apps.folder", parents: [ROOT] },
    ARCHIVE111111: { name: "Archive", mimeType: "application/vnd.google-apps.folder", parents: [ROOT] },
    DOCA111111111: { name: "Rules.pdf", mimeType: "application/pdf", parents: [ROOT], webViewLink: "https://drive/A" },
    DOCB111111111: { name: "Safety.docx", mimeType: "application/msword", parents: ["SUB1111111111"], webViewLink: "https://drive/B" },
    DOCC111111111: { name: "Old.pdf", mimeType: "application/pdf", parents: ["ARCHIVE111111"], webViewLink: "https://drive/C" },
    GDOC111111111: { name: "Agenda", mimeType: "application/vnd.google-apps.document", parents: [ROOT] },
    OUTSIDE111111: { name: "Elsewhere.pdf", mimeType: "application/pdf", parents: ["OTHERROOT11111"] },
    OTHERROOT11111: { name: "Other", mimeType: "application/vnd.google-apps.folder", parents: [] },
  };
  const db = openDb(":memory:");
  db.prepare("INSERT INTO roles (role, label, rank, active) VALUES ('editor','Editor',2,1),('viewer','Viewer',1,1)").run();
  db.prepare("INSERT INTO role_perms (role, domain, codes) VALUES ('editor','documents','rwd'),('viewer','documents','r')").run();
  const sent = [];
  return { files, db, sent, ctx: { db, user: { email: "e@x.y", role: "editor", name: "Ed" }, config: { docsFolderId: ROOT, club: { email: "club@x.y" } }, drive: fakeDrive(files), mail: { send: async m => sent.push(m) } } };
}

test("documents: sync adds new files as Draft rows with a version, skips the archive, then follows renames and flags missing files", async () => {
  const { files, db, ctx } = world();
  const r = await D.syncDocs({}, ctx);
  assert.equal(r.success, true, JSON.stringify(r)); assert.equal(r.scanned, 4); assert.equal(r.added, 3);   // Rules, Safety, Agenda (Old.pdf is archived)
  const rows = db.prepare("SELECT * FROM documents ORDER BY title").all();
  assert.deepEqual(rows.map(d => [d.title, d.category, d.status, d.version]), [["Agenda", "Root", "Draft", "1"], ["Rules.pdf", "Root", "Draft", "1"], ["Safety.docx", "Policies", "Draft", "1"]]);
  assert.equal(db.prepare("SELECT count(*) n FROM document_versions").get().n, 3);
  assert.equal((await D.syncDocs({}, ctx)).added, 0);   // again: nothing new
  files.DOCA111111111.name = "Rules 2026.pdf"; delete files.DOCB111111111;
  db.prepare("UPDATE documents SET keywords = 'mine' WHERE title = 'Agenda'").run();
  files.GDOC111111111.name = "Agenda v2";
  const r3 = await D.syncDocs({}, ctx);
  assert.deepEqual(r3.missing, ["Safety.docx"]); assert.equal(r3.updated, 1);
  assert.equal(db.prepare("SELECT title FROM documents WHERE drive_file_id='DOCA111111111'").get().title, "Rules 2026.pdf");
  assert.equal(db.prepare("SELECT title FROM documents WHERE drive_file_id='GDOC111111111'").get().title, "Agenda");   // user-owned title kept
  assert.equal(db.prepare("SELECT drive_status s FROM documents WHERE drive_file_id='DOCB111111111'").get().s, "Missing");
  files.DOCB111111111 = { name: "Safety.docx", mimeType: "application/msword", parents: ["SUB1111111111"], webViewLink: "https://drive/B" };
  await D.syncDocs({}, ctx);
  assert.equal(db.prepare("SELECT drive_status s FROM documents WHERE drive_file_id='DOCB111111111'").get().s, "");
});

test("documents: browsing is limited to the documents folder tree", async () => {
  const { ctx } = world();
  const ok = await D.listChildren({ folderId: "SUB1111111111" }, ctx);
  assert.deepEqual(ok.files.map(f => f.name), ["Safety.docx"]);
  assert.equal((await D.listChildren({ folderId: "OTHERROOT11111" }, ctx)).error, "Error: Forbidden");
  assert.equal((await D.fileMeta({ fileId: "OUTSIDE111111" }, ctx)).success, false);
  assert.equal((await D.listChildren({ folderId: "../x" }, ctx)).success, false);
  const rec = await D.listRecursive({}, ctx);
  assert.deepEqual(rec.files.map(f => [f.name, f.category]).sort(), [["Agenda", "Root"], ["Old.pdf", "Archive"], ["Rules.pdf", "Root"], ["Safety.docx", "Policies"]]);
  assert.equal((await D.listChildren({ folderId: ROOT }, { ...ctx, user: { email: "n@x.y", role: "nobody" } })).success, false);
});

test("documents: archive moves into Archive; update replaces bytes but not Google files; upload goes to the documents folder via uploadNew", async () => {
  const { files, ctx } = world();
  assert.equal((await D.archiveFile({ fileId: "DOCA111111111" }, ctx)).archiveId, "ARCHIVE111111");
  assert.deepEqual(files.DOCA111111111.parents, ["ARCHIVE111111"]);
  assert.equal((await D.archiveFile({ fileId: "OUTSIDE111111" }, ctx)).success, false);
  const u = await D.updateFile({ fileId: "DOCB111111111", data: Buffer.from("x").toString("base64"), mimeType: "application/pdf" }, ctx);
  assert.equal(u.id, "DOCB111111111");
  assert.match((await D.updateFile({ fileId: "GDOC111111111", data: "eA==" }, ctx)).error, /can't be replaced/);
  assert.equal((await D.updateFile({ fileId: "DOCB111111111" }, ctx)).success, false);
  const up = await forward({ target: "fileGateway", body: { action: "uploadNew", folder: "documents", name: "Minutes: Dec.pdf", data: "eA==", mimeType: "application/pdf" } }, ctx);
  assert.equal(up.fileId, "NEW1"); assert.equal(up.link, "https://drive/NEW1");
  const viewer = await D.archiveFile({ fileId: "DOCB111111111" }, { ...ctx, user: { email: "v@x.y", role: "viewer" } });
  assert.equal(viewer.success, false);
});

test("documents: review notification goes to current committee emails, falling back to the club address", async () => {
  const { db, ctx, sent } = world();
  db.prepare("INSERT INTO committee (role, member, email, end_of_term) VALUES ('President','P','p@x.y','2099-01-01'),('Secretary','S','s@x.y',''),('Ex','E','e@x.y','2001-01-01'),('Treasurer','T','','')").run();
  const r = await forward({ target: "documents", body: { action: "sendReviewNotification", docTitle: "Rules", docLink: "https://drive/A", category: "Root", version: "2", uploader: "Ed" } }, ctx);
  assert.equal(r.status, "success"); assert.equal(sent[0].to, "p@x.y,s@x.y"); assert.match(sent[0].text, /Version: v2/); assert.equal(sent[0].subject, "Document Open for Review: Rules");
  db.prepare("DELETE FROM committee").run();
  await D.sendReviewNotification({ docTitle: "R", docLink: "l", category: "c", version: "1", uploader: "u" }, ctx);
  assert.equal(sent[1].to, "club@x.y");
});
