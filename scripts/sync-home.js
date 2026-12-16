// npm run sync-home -- <path to a checkout of the Home repo>
// Copies Home into public/Home and points its GATEWAY_URL at this server (/gateway). The Home repo itself is not changed.
const fs = require("fs"), path = require("path");
const src = process.argv[2], dest = path.join(__dirname, "..", "public", "Home");
if (!src || !fs.existsSync(path.join(src, "shared.js"))) { console.error("Usage: npm run sync-home -- <path to Home checkout>"); process.exit(1); }
fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(src, dest, { recursive: true, filter: f => !/[\\/](\.git|node_modules)([\\/]|$)/.test(f) && !/appsscript\.json$|\.code-workspace$/.test(f) });
const shared = path.join(dest, "shared.js"), text = fs.readFileSync(shared, "utf8");
const patched = text.replace(/^const GATEWAY_URL = ".*?";/m, 'const GATEWAY_URL = location.origin + "/gateway";');
if (patched === text) { console.error("Could not find GATEWAY_URL in shared.js"); process.exit(1); }
fs.writeFileSync(shared, patched);
// The front page reads its data from the Home Data API; point it at this server's /homedata.
const idx = path.join(dest, "index.html");
if (fs.existsSync(idx)) {
  const h = fs.readFileSync(idx, "utf8"), hp = h.replace(/^(\s*const HOME_DATA_API = ).*?;/m, '$1location.origin + "/homedata";');
  if (hp === h) console.warn("Could not find HOME_DATA_API in index.html");
  fs.writeFileSync(idx, hp);
}
// Hero "Live Results" button: reads the public /live endpoint (events In Progress), not the signed-in gateway.
if (fs.existsSync(idx)) {
  const h = fs.readFileSync(idx, "utf8"), i = h.indexOf("async function checkLiveResults() {"), j = h.indexOf("async function initApp() {");
  if (i < 0 || j < i) console.warn("Could not find checkLiveResults in index.html; hero Live Results not patched");
  else fs.writeFileSync(idx, h.slice(0, i) + fs.readFileSync(path.join(__dirname, "live-check.js"), "utf8") + h.slice(j));
}
// admin.html gets a "What's new" card (version + changelog, editors and above) above the audit log.
const adm = path.join(dest, "admin.html");
if (fs.existsSync(adm)) {
  const a = fs.readFileSync(adm, "utf8"), card = fs.readFileSync(path.join(__dirname, "version-card.html"), "utf8");
  if (a.includes("<!-- AUDIT LOG -->")) fs.writeFileSync(adm, a.replace("<!-- AUDIT LOG -->", card + "\n    <!-- AUDIT LOG -->"));
  else console.warn("Could not find the AUDIT LOG marker in admin.html; version card not added");
}
// Social results are now scored (scratch), so the capture page hint changes.
const cap = path.join(dest, "captureResults.html");
if (fs.existsSync(cap)) fs.writeFileSync(cap, fs.readFileSync(cap, "utf8").replace("Saves the social event results to the Processed folder. No series scoring.", "Saves the social event results, scored as scratch racing (low point, no discards)."));
// Home's racingScores.js is replaced by the one scoring engine (same global, RacingScoring, plus the full engine).
fs.copyFileSync(path.join(__dirname, "..", "src", "scoring", "engine.js"), path.join(dest, "racingScores.js"));
// smmcApp's own versions of Home pages (ARYA changes) win over the Home repo's copy. Delete a file from scripts/home-overrides once the Home repo has the same change.
const ov = path.join(__dirname, "home-overrides");
if (fs.existsSync(ov)) for (const f of fs.readdirSync(ov)) { fs.copyFileSync(path.join(ov, f), path.join(dest, f)); console.log("Kept smmcApp version of " + f); }
console.log("Home copied to public/Home; GATEWAY_URL is now location.origin + /gateway.");
