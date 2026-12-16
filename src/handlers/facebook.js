// Facebook gateway actions: preview a post image, run the queue now, token check, and the background pictures for event notices (Drive folder).
const F = require("../facebook");
const { checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: "Error: " + (e.message || e) });
const drive = ctx => ctx.drive || require("../drive").drive;
const run = fn => async (p, ctx) => { try { return await fn(p, { ...ctx, drive: drive(ctx) }); } catch (e) { return fail(e); } };

/** A PNG preview of a results post. spreadsheetId carries the event's hex key (queue rows made by smmcApp); hexKey is also accepted. */
const previewFacebookImage = run(async (p, ctx) => {
  checkAccess(ctx.db, ctx.user, "media", "Queue", "r");
  const ref = String(p.hexKey || p.spreadsheetId || "").trim();
  if (!ref) return { success: false, error: "Error: Missing spreadsheetId" };
  const png = await F.renderForRow(ctx, { post_type: "RESULTS", hex_key: ref, spreadsheet_id: String(p.spreadsheetId || ref) });
  return { success: true, imageBase64: "data:image/png;base64," + png.toString("base64") };
});

/** Posts what is waiting in the queue now (the Media page calls this after Fix and re-queue). */
const processFacebookQueue = run(async (p, ctx) => {
  checkAccess(ctx.db, ctx.user, "media", "Queue", "w");
  if (!F.configured(ctx.config)) return { success: false, error: "Error: Facebook is not set up (FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN in .env)" };
  const done = await F.processQueue(ctx, 10);
  return { success: true, result: done.length ? `Processed ${done.length}: ${done.filter(d => d.status === "POSTED").length} posted, ${done.filter(d => d.status === "FAILED").length} failed` : "Nothing waiting", posted: done };
});

const checkFacebookToken = run(async (p, ctx) => ({ success: true, ...(await F.checkToken(ctx)) }));
checkFacebookToken.admin = true;

/** Pictures available as event notice backgrounds, from the Drive folder EVENT_BG_FOLDER_ID. */
const listBackgroundImages = run(async (p, ctx) => {
  checkAccess(ctx.db, ctx.user, "media", "Queue", "r");
  if (!ctx.config.eventBgFolderId) return { success: true, files: [] };
  const files = await ctx.drive.list(ctx.config.eventBgFolderId, { mime: "image/" });
  return { success: true, files: files.map(f => ({ id: f.id, name: f.name })) };
});

/** { name, mimeType, data (base64) } -> saved in the background folder; returns { fileId }. */
const uploadNoticeBackground = run(async (p, ctx) => {
  checkAccess(ctx.db, ctx.user, "media", "Queue", "w");
  if (!ctx.config.eventBgFolderId) return { success: false, error: "Error: EVENT_BG_FOLDER_ID is not set in .env" };
  if (!/^image\//.test(String(p.mimeType || ""))) return { success: false, error: "Error: Only pictures can be used as a background" };
  const data = Buffer.from(String(p.data || ""), "base64");
  if (!data.length || data.length > 8 * 1024 * 1024) return { success: false, error: "Error: Picture is empty or over 8 MB" };
  const name = String(p.name || "background").replace(/[^\w .()-]/g, "_").slice(0, 100);
  const f = await ctx.drive.upload(ctx.config.eventBgFolderId, { name, mimeType: p.mimeType, data });
  audit(ctx.db, ctx.user, "append", "media", "Backgrounds", f.id, name, "", `${data.length} bytes`);
  return { success: true, fileId: f.id, name: f.name };
});

module.exports = { previewFacebookImage, processFacebookQueue, checkFacebookToken, listBackgroundImages, uploadNoticeBackground };
