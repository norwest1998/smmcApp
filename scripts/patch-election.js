// Points the election pages at this server. Call from sync-home after copying Home into <dir>:
//   require("./patch-election")(path.join(root, "public", "Home"));
// Idempotent. The Apps Script exec URL is replaced only on the three election lines.
const fs = require("fs");
const path = require("path");

const EXEC = /"https:\/\/script\.google\.com\/macros\/s\/AKfycbwRHXQLc8xvCAkML6tF5utVQDlz_VineYKjsJPT-ZiKbEIPdLTPqhCg6A5191hgtUI0hA\/exec"/g;
const GW = '"/gateway"';

const PATCHES = [
  { file: "committeeFormation.js", edit: s => s.replace(EXEC, GW) },
  { file: "nominations.html", edit: s => s.replace(EXEC, GW) },
  // nav link: the page asks for the election phase with no token, so use the public action
  { file: "index.html", edit: s => s.replace(new RegExp(EXEC.source + "(,[\\s\\S]{0,200}?action:\\s*)\"status\"", "g"), GW + '$1"electionStatus"') },
];

module.exports = function patchElection(dir) {
  const done = [];
  for (const { file, edit } of PATCHES) {
    const f = path.join(dir, file);
    if (!fs.existsSync(f)) continue;
    const before = fs.readFileSync(f, "utf8"), after = edit(before);
    if (after !== before) { fs.writeFileSync(f, after); done.push(file); }
  }
  return done;
};
