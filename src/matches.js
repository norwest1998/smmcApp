// Match racing publish: re-scores a series' stored matches (round robin, optional knockout) with the one scoring engine and publishes the result:
// match_results (final places), series entries' points, and on a final publish the series winner and runner-up, the series' events marked Processed,
// and one Facebook post (the overall table). Every write replaces what was there, so publishing again is safe.
const E = require("./scoring/engine");
const D = require("./scoring/data");
const { audit } = require("./access");
const F = require("./facebook");

const s = v => String(v ?? "").trim();

function publishMatches(db, user, config, { seriesId, season }) {
  const series = D.context(db).seriesById[s(seriesId).toLowerCase()];
  if (!series) throw new Error(`Series '${seriesId}' not found.`);
  season = s(season);
  if (!/^\d{4}-\d{2}$/.test(season)) throw new Error(`Season '${season}' is not in the form 2026-27.`);
  const specs = (series.resolvedFormat && series.resolvedFormat.raceSpecs) || [], spec = t => specs.find(x => x.raceType === t);
  if (!spec("round_robin")) throw new Error(`${series.name} has no round robin race spec.`);
  const rrCfg = Object.assign({ cycles: 1, win: 10, lose: 0 }, spec("round_robin").config);
  const koCfg = spec("knockout") ? Object.assign({ advance: 8, win: 10, lose: 0 }, spec("knockout").config) : null;

  // 1. read
  const entries = db.prepare("SELECT * FROM series_entries WHERE lower(trim(series_id)) = ? AND trim(season) = ? AND lower(trim(status)) = 'entered'").all(series.id.toLowerCase(), season);
  const ids = entries.map(e => s(e.member_id)), overrides = Object.fromEntries(entries.map(e => [s(e.member_id), Number(e.seed_override) || 0]));
  const matches = db.prepare("SELECT * FROM matches WHERE lower(trim(series_id)) = ? AND trim(season) = ?").all(series.id.toLowerCase(), season).map(m => ({
    matchId: s(m.match_id), seriesId: s(m.series_id), season: s(m.season), stage: s(m.stage).toUpperCase(), round: Number(m.round) || 1, matchNo: Number(m.match_no) || 0,
    memberA: s(m.member_a), memberB: s(m.member_b), winner: s(m.winner), status: s(m.status) || "scheduled", pointsA: s(m.points_a), pointsB: s(m.points_b) }));

  // 2. validate
  const errs = [], known = new Set(ids);
  if (!matches.length) errs.push("No matches recorded for this series and season.");
  for (const m of matches) {
    for (const id of [m.memberA, m.memberB]) if (id && !known.has(id)) errs.push(`Match ${m.stage} ${m.matchNo}: ${id} is not an entered skipper.`);
    if (m.winner && m.winner !== m.memberA && m.winner !== m.memberB) errs.push(`Match ${m.stage} ${m.matchNo}: winner ${m.winner} did not sail in it.`);
  }
  if (errs.length) throw new Error(errs.join(" "));

  // 3. score
  const done = m => !!m.winner && m.status.toUpperCase() !== "SCHEDULED";
  const table = E.roundRobinTable(matches, rrCfg, ids, overrides), totals = E.seriesTotals(matches, rrCfg, koCfg || {}), champ = E.champion(matches);
  const rrDone = matches.filter(m => ["RR", "TB"].includes(m.stage)).every(done);
  const isFinal = koCfg ? !!champ : (rrDone && !table.unresolved.length);
  const places = E.placings(matches, table), rowOf = Object.fromEntries(table.rows.map(r => [r.id, r]));
  const nameOf = id => { const m = db.prepare("SELECT member_name FROM members WHERE trim(id) = ?").get(id); return m ? s(m.member_name) : (/^G-/.test(id) ? "Guest" : id); };
  const status = isFinal ? "Final" : "Provisional", now = new Date().toISOString();

  // 4. publish
  let events = [], queued = null;
  db.transaction(() => {
    db.prepare("DELETE FROM match_results WHERE lower(trim(series_id)) = ? AND trim(season) = ?").run(series.id.toLowerCase(), season);
    for (const p of places) { const r = rowOf[p.id] || {};
      db.prepare("INSERT INTO match_results (series_id, season, place, member_id, skipper, rr_played, rr_wins, rr_points, total_points, status, published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(series.id, season, p.place, p.id, nameOf(p.id), r.played || 0, r.wins || 0, r.points || 0, totals[p.id] || 0, status, now); }
    for (const e of entries) db.prepare("UPDATE series_entries SET series_points = ? WHERE entry_id = ?").run(totals[s(e.member_id)] || 0, e.entry_id);
    const winner = places.find(p => p.place === 1), runner = places.find(p => p.place === 2);
    if (isFinal && winner) db.prepare("UPDATE series SET series_winner = ?, runner_up = ?, winner_points = ? WHERE lower(trim(id)) = ?")
      .run(winner.id, runner ? runner.id : "", String(totals[winner.id] || 0), series.id.toLowerCase());
    if (isFinal) {
      const today = new Date().toISOString().slice(0, 10), y = parseInt(season, 10);
      for (const ev of db.prepare("SELECT hex_key, date, season FROM events WHERE lower(trim(series_id)) = ? ORDER BY date").all(series.id.toLowerCase())) {
        if (s(ev.season) && s(ev.season) !== season) continue;
        const iso = isoDate(ev.date);
        if (iso && iso > today) continue;
        db.prepare("UPDATE events SET results = 'Processed' WHERE hex_key = ?").run(ev.hex_key); events.push(s(ev.hex_key));
      }
    }
    audit(db, user, "publish", "racing", "Matches", series.id, `${status} ${season}`, "", places.map(p => `${p.place}:${nameOf(p.id)}`).join(", "));
  })();
  if (isFinal) queued = queueFacebook(db, config, series, season, events[events.length - 1] || "");
  return { status, bookId: "", places: places.map(p => ({ place: p.place, id: p.id, name: nameOf(p.id), points: totals[p.id] || 0 })), unresolvedTies: table.unresolved.length, eventsProcessed: events, facebookQueued: !!queued };
}

function isoDate(v) {
  const t = s(v); let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/); if (m) return m[0];
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
}

/** Queues the overall table for a Facebook post, once per series and season (a FAILED post is queued again). */
function queueFacebook(db, config, series, season, eventId) {
  try {
    if (!F.configured(config)) return null;
    const ref = `series:${series.id}:${season}`;
    for (const t of ["post_queue", "post_queue_archive"])
      if (db.prepare(`SELECT 1 FROM ${t} WHERE trim(spreadsheet_id) = ? AND upper(trim(status)) <> 'FAILED'`).get(ref)) return null;
    return db.prepare(`INSERT INTO post_queue (status, post_type, hex_key, spreadsheet_id, sheet_id, spreadsheet_name, sheet_name, regatta_name, race_date, background_img_id, weather_snippet, tagline, race_report, created, started, post_id, completed, error)
      VALUES ('PENDING','RESULTS',?,?,'',?,'Overall Results',?,?,'','','',?,?,'','','','')`).run(eventId, ref, `${series.name} ${season}`, series.name, new Date().toISOString().slice(0, 10), `${series.name} ${season} match racing final results`, new Date().toISOString()).lastInsertRowid;
  } catch (e) { console.warn("match facebook queue:", e.message); return null; }
}

module.exports = { publishMatches };
