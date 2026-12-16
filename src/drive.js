// Google Drive through the service account (GOOGLE_APPLICATION_CREDENTIALS). Documents, results-folder images and Facebook backgrounds stay in Drive.
// The folder (or file) must be shared with the service account's email. Not tested against real Google from the sandbox: tests inject `request`.
const BASE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const FIELDS = "id,name,mimeType,modifiedTime,createdTime,size,description,parents,webViewLink,trashed";

let auth;
async function googleRequest(opts) {
  const { GoogleAuth } = require("google-auth-library");
  auth = auth || new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/drive"] });
  const client = await auth.getClient();
  const res = await client.request(opts);
  return res.data;
}

/** request({ url, method, data, params, headers, responseType }) -> parsed body (Buffer-like for responseType "arraybuffer"). */
function createDrive(request = googleRequest) {
  const q = s => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const common = { supportsAllDrives: true, includeItemsFromAllDrives: true };

  async function list(folderId, { mime, nameContains, orderBy = "name", pageSize = 200 } = {}) {
    if (!folderId) throw new Error("No Drive folder id given");
    const parts = [`'${q(folderId)}' in parents`, "trashed = false"];
    if (mime) parts.push(mime.endsWith("/") ? `mimeType contains '${q(mime)}'` : `mimeType = '${q(mime)}'`);
    if (nameContains) parts.push(`name contains '${q(nameContains)}'`);
    const out = []; let pageToken = "";
    do {
      const r = await request({ url: BASE + "/files", method: "GET", params: { q: parts.join(" and "), fields: `nextPageToken,files(${FIELDS})`, orderBy, pageSize, ...(pageToken ? { pageToken } : {}), ...common } });
      out.push(...(r.files || [])); pageToken = r.nextPageToken || "";
    } while (pageToken && out.length < 2000);
    return out;
  }
  /** Every file under a folder, level by level (folders batched into one query). Each file gets its folder path; files under a top-level "Archive" folder get archived: true. */
  async function tree(rootId, archiveName = "Archive") {
    const out = []; let level = [{ id: rootId, path: "", archived: false }];
    while (level.length) {
      const next = [];
      for (let i = 0; i < level.length; i += 40) {
        const chunk = level.slice(i, i + 40), byId = Object.fromEntries(chunk.map(f => [f.id, f]));
        const query = "(" + chunk.map(f => `'${q(f.id)}' in parents`).join(" or ") + ") and trashed = false";
        let pageToken = "";
        do {
          const r = await request({ url: BASE + "/files", method: "GET", params: { q: query, fields: `nextPageToken,files(${FIELDS})`, pageSize: 1000, ...(pageToken ? { pageToken } : {}), ...common } });
          for (const f of r.files || []) {
            const par = byId[(f.parents || []).find(id => byId[id])];
            if (!par) continue;
            if (f.mimeType === "application/vnd.google-apps.folder") next.push({ id: f.id, path: par.path ? par.path + "/" + f.name : f.name, archived: par.archived || (!par.path && f.name === archiveName) });
            else out.push({ id: f.id, name: f.name, mimeType: f.mimeType, link: f.webViewLink, category: par.path || "Root", archived: par.archived });
          }
          pageToken = r.nextPageToken || "";
        } while (pageToken);
      }
      level = next;
    }
    return out;
  }
  /** Files anywhere the account can see whose name contains text (newest first). */
  async function search(text, pageSize = 20) {
    const r = await request({ url: BASE + "/files", method: "GET", params: { q: `name contains '${q(text)}' and trashed = false`, fields: `files(${FIELDS})`, orderBy: "modifiedTime desc", pageSize, ...common } });
    return r.files || [];
  }
  const get = (id, fields = FIELDS) => request({ url: `${BASE}/files/${encodeURIComponent(id)}`, method: "GET", params: { fields, supportsAllDrives: true } });
  async function download(id) {
    const d = await request({ url: `${BASE}/files/${encodeURIComponent(id)}`, method: "GET", params: { alt: "media", supportsAllDrives: true }, responseType: "arraybuffer" });
    return Buffer.isBuffer(d) ? d : Buffer.from(d);
  }
  /** Google Docs, Sheets and Slides cannot be downloaded as they are; export them (default PDF). */
  async function exportFile(id, mimeType = "application/pdf") {
    const d = await request({ url: `${BASE}/files/${encodeURIComponent(id)}/export`, method: "GET", params: { mimeType }, responseType: "arraybuffer" });
    return Buffer.isBuffer(d) ? d : Buffer.from(d);
  }
  async function upload(folderId, { name, mimeType = "application/octet-stream", data, description, convertTo }) {
    const boundary = "smmc" + Math.random().toString(16).slice(2);
    const meta = JSON.stringify({ name, ...(convertTo ? { mimeType: convertTo } : {}), ...(folderId ? { parents: [folderId] } : {}), ...(description ? { description } : {}) });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
      Buffer.isBuffer(data) ? data : Buffer.from(data), Buffer.from(`\r\n--${boundary}--`)]);
    return request({ url: UPLOAD + "/files", method: "POST", params: { uploadType: "multipart", fields: FIELDS, supportsAllDrives: true },
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, data: body });
  }
  /** Replace the contents of an existing file. */
  const updateContent = (id, { mimeType = "application/octet-stream", data }) => request({ url: `${UPLOAD}/files/${encodeURIComponent(id)}`, method: "PATCH",
    params: { uploadType: "media", fields: FIELDS, supportsAllDrives: true }, headers: { "Content-Type": mimeType }, data: Buffer.isBuffer(data) ? data : Buffer.from(data) });
  /** Rename, change the description, or move (addParents / removeParents). */
  const update = (id, { name, description, addParents, removeParents } = {}) => request({ url: `${BASE}/files/${encodeURIComponent(id)}`, method: "PATCH",
    params: { fields: FIELDS, supportsAllDrives: true, ...(addParents ? { addParents } : {}), ...(removeParents ? { removeParents } : {}) },
    data: { ...(name !== undefined ? { name } : {}), ...(description !== undefined ? { description } : {}) } });
  const trash = id => request({ url: `${BASE}/files/${encodeURIComponent(id)}`, method: "PATCH", params: { supportsAllDrives: true }, data: { trashed: true } });
  const createFolder = (parentId, name) => request({ url: BASE + "/files", method: "POST", params: { fields: FIELDS, supportsAllDrives: true },
    data: { name, mimeType: "application/vnd.google-apps.folder", ...(parentId ? { parents: [parentId] } : {}) } });
  return { list, tree, search, get, download, exportFile, upload, updateContent, update, trash, createFolder };
}

module.exports = { createDrive, drive: createDrive() };
