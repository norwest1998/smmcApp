// npm run check-scores [-- <seriesId>]
// Re-scores every stored round with the scoring engine and compares each race score with the one recorded from the old Sheets.
// Differences mean the engine and the old scoring disagree for that round (or the recorded data is incomplete). Nothing is changed.
const { dbPath } = require("./config");
const { openDb } = require("./db");
const E = require("./scoring/engine");
const D = require("./scoring/data");

const db = openDb(dbPath), ctx = D.context(db), only = (process.argv[2] || "").toLowerCase();
let rounds = 0, boats = 0, diffs = 0, skipped = 0;
for (const r of db.prepare("SELECT * FROM rounds ORDER BY race_date, round_no").all()) {
  if (only && String(r.series_id).trim().toLowerCase() !== only) continue;
  const series = ctx.seriesById[String(r.series_id).trim().toLowerCase()];
  const label = `${r.series_id} ${r.season} round ${r.round_no} (${r.event_id})`;
  if (!series || !series.resolvedFormat) { console.log("skipped  ", label, "- series or format not found"); skipped++; continue; }
  const parsed = D.rebuildParsed(db, r);
  if (!parsed) { console.log("skipped  ", label, "- no results rows"); skipped++; continue; }
  series.participation = null;
  try { series.participation = D.participationFor(series); } catch (_) {}
  const res = E.scoreRound(parsed, [], series), bad = [];
  rounds++;
  const races = db.prepare("SELECT id FROM races WHERE round_id = ? ORDER BY race_no").all(r.id);
  for (const sc of res.ranked) {
    boats++;
    let k = -1;
    races.forEach((race, i) => {
      const inRace = [parsed.races[i].positions, parsed.races[i].dns, parsed.races[i].dnf, parsed.races[i].raceRO].some(l => l.includes(sc.boatId));
      if (!inRace) return;
      k++;
      const stored = db.prepare("SELECT points FROM results WHERE race_id = ? AND trim(boat_id) = ?").get(race.id, sc.boatId);
      if (stored && stored.points !== null && Math.abs(stored.points - sc.racescore[k]) > 0.005)
        bad.push(`${sc.member} race ${i + 1}: stored ${stored.points}, engine ${sc.racescore[k]}`);
    });
  }
  if (bad.length) { diffs += bad.length; console.log("DIFFERENT", label); bad.slice(0, 5).forEach(x => console.log("           ", x)); if (bad.length > 5) console.log(`            ... ${bad.length - 5} more`); }
}
console.log(`\n${rounds} rounds, ${boats} boat entries checked, ${diffs} race score difference(s), ${skipped} round(s) skipped. Engine ${E.ENGINE_VERSION}.`);
