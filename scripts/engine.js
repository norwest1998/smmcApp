// npm run engine:export -- <folder> [more folders...]   copies the scoring engine (as racingScores.js) into other projects
// npm run engine:check  -- <folder> [more folders...]   fails if a copy differs from src/scoring/engine.js
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const [mode, ...dirs] = process.argv.slice(2);
const src = path.join(__dirname, "..", "src", "scoring", "engine.js"), text = fs.readFileSync(src);
const sum = b => crypto.createHash("sha256").update(b).digest("hex").slice(0, 12);
if (!["export", "check"].includes(mode) || !dirs.length) { console.error("Usage: node scripts/engine.js export|check <folder> [...]"); process.exit(1); }
let bad = 0;
for (const d of dirs) {
  const f = path.join(d, "racingScores.js");
  if (mode === "export") { fs.copyFileSync(src, f); console.log("wrote", f); continue; }
  const same = fs.existsSync(f) && sum(fs.readFileSync(f)) === sum(text);
  console.log(same ? "same     " : "DIFFERENT", f); if (!same) bad++;
}
console.log("engine", sum(text)); process.exit(bad ? 1 : 0);
