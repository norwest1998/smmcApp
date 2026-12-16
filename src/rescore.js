// npm run rescore [-- <seriesId>] [--apply]
// Re-scores every stored round with the engine and rewrites results.points, results.discard_points and series_scores.
// Without --apply it only reports. With --apply the database file is copied to data/smmc.db.before-rescore-<time> first,
// and each changed round gets an audit_log row holding the old and new race scores.
const fs = require("fs");
const { dbPath } = require("./config");
const { openDb } = require("./db");
const E = require("./scoring/engine");
const D = require("./scoring/data");
const { audit } = require("./access");

const args = process.argv.slice(2), apply = args.includes("--apply"), only = (args.find(a => !a.startsWith("--")) || "").toLowerCase();
const db = openDb(dbPath), ctx = D.context(db);
if (apply) { db.pragma("wal_checkpoint(TRUNCATE)"); const b = dbPath + ".before-rescore-" + new Date().toISOString().replace(/[:.]/g, "-"); fs.copyFileSync(dbPath, b); console.log("Backup:", b); }

const updRes = db.prepare("UPDATE results SET points = ?, discard_points = ? WHERE race_id = ? AND trim(boat_id) = ?");
const updSs = db.prepare("UPDATE series_scores SET total_points = ?, total_discard = ?, top3_count = ? WHERE round_id = ? AND trim(boat_id) = ?");
let rounds = 0, changedRounds = 0, changedRows = 0, skipped = 0;
for (const r of db.prepare("SELECT * FROM rounds ORDER BY race_date, round_no").all()) {
  if (only && String(r.series_id).trim().toLowerCase() !== only) continue;
  const series = ctx.seriesById[String(r.series_id).trim().toLowerCase()], label = `${r.series_id} ${r.season} round ${r.round_no} (${r.event_id})`;
  const parsed = series && series.resolvedFormat ? D.rebuildParsed(db, r) : null;
  if (!parsed) { console.log("skipped  ", label); skipped++; continue; }
  series.participation = null; try { series.participation = D.participationFor(series); } catch (_) {}
  const res = E.scoreRound(parsed, [], series), races = db.prepare("SELECT id FROM races WHERE round_id = ? ORDER BY race_no").all(r.id);
  const changes = [], work = [];
  rounds++;
  for (const sc of res.ranked) {
    let k = -1;
    races.forEach((race, i) => {
      const pr = parsed.races[i];
      if (![pr.positions, pr.dns, pr.dnf, pr.raceRO].some(l => l.includes(sc.boatId))) return;
      k++;
      const pts = sc.racescore[k], disc = sc.discards && sc.discards[k] ? pts : 0;
      const old = db.prepare("SELECT points, discard_points FROM results WHERE race_id = ? AND trim(boat_id) = ?").get(race.id, sc.boatId);
      if (old && (Math.abs((old.points ?? -1) - pts) > 0.005 || Math.abs((old.discard_points ?? 0) - disc) > 0.005)) {
        changes.push(`${sc.member} race ${i + 1}: ${old.points}/${old.discard_points} -> ${pts}/${disc}`);
        work.push(() => updRes.run(pts, disc, race.id, sc.boatId));
      }
    });
    const gross = Math.round(sc.racescore.reduce((a, v) => a + v, 0) * 100) / 100, dsum = Math.round(sc.racescore.reduce((a, v, j) => a + (sc.discards[j] ? v : 0), 0) * 100) / 100, top3 = sc.placements.filter(p => typeof p === "number" && p <= 3).length;
    const o = db.prepare("SELECT total_points, total_discard FROM series_scores WHERE round_id = ? AND trim(boat_id) = ?").get(r.id, sc.boatId);
    if (o && (Math.abs((o.total_points ?? -1) - gross) > 0.005 || Math.abs((o.total_discard ?? 0) - dsum) > 0.005)) {
      changes.push(`${sc.member} round total (before discards): ${o.total_points}/${o.total_discard} -> ${gross}/${dsum}`);
      work.push(() => updSs.run(gross, dsum, top3, r.id, sc.boatId));
    }
  }
  if (!changes.length) continue;
  changedRounds++; changedRows += changes.length;
  console.log(apply ? "UPDATED  " : "WOULD UPDATE", label); changes.slice(0, 8).forEach(x => console.log("           ", x)); if (changes.length > 8) console.log(`            ... ${changes.length - 8} more`);
  if (apply) db.transaction(() => {
    work.forEach(f => f());
    audit(db, { email: "rescore", name: "rescore", sid: "" }, "update", "results", "RaceResultsArchive", r.event_id, `rescore engine ${E.ENGINE_VERSION}: ${label}`, "", changes.join("\n"), true);
  })();
}
// Round and overall totals (handicap movement, net points, positions) rebuilt for every series and season stored.
const combos = db.prepare("SELECT DISTINCT lower(trim(series_id)) AS sid, trim(season) AS season FROM rounds").all().filter(c => !only || c.sid === only);
if (apply) db.transaction(() => combos.forEach(c => { const se = ctx.seriesById[c.sid]; if (se && se.resolvedFormat) D.rebuildSeriesTotals(db, se, { ...ctx, season: c.season }); }))();
console.log(`${combos.length} series/season total(s) ${apply ? "rebuilt" : "would be rebuilt"}.`);
console.log(`\n${rounds} rounds checked, ${changedRounds} ${apply ? "updated" : "need updating"} (${changedRows} change(s)), ${skipped} skipped.${apply ? "" : " Run again with --apply to write them."}`);
