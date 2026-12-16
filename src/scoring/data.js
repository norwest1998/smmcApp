// SQLite side of scoring: loads master data into the shapes the engine expects, and stores scored rounds.
// All scoring rules live in engine.js; nothing here decides a score.
const crypto = require("crypto");
const E = require("./engine");

const isTrue = v => v === true || String(v).trim().toUpperCase() === "TRUE";
const num = v => (v === "" || v === null || v === undefined || !isFinite(Number(v)) ? null : Number(v));
const s = x => String(x == null ? "" : x).trim();

/** Current sailing season, e.g. "2026-27": settings.season, else master Variables column E row 2, else from today's date. */
function season(db) {
  const set = db.prepare("SELECT value FROM settings WHERE key = 'season'").get();
  if (set && s(set.value)) return s(set.value);
  const e2 = db.prepare("SELECT value FROM variables WHERE position = 1 ORDER BY rowid LIMIT 1 OFFSET 4").get();
  if (e2 && s(e2.value)) return s(e2.value);
  const d = new Date(), y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1;
  return y + "-" + String(y + 1).slice(2);
}

function normRosterMode(raw, allowed) {
  const k = s(raw).toLowerCase().replace(/[\s_-]+/g, "");
  if (k === "") return (allowed || []).length ? "Class" : "GeneralHandicap";
  if (k === "class") return "Class";
  if (k === "generalhandicap" || k === "general") return "GeneralHandicap";
  if (k === "anyactive" || k === "any") return "AnyActive";
  return "Invalid";
}
function rosterProblem(series) {
  if (!series) return "";
  if (series.rosterMode === "Invalid") return `Series ${series.id}: RosterMode '${series.rosterModeRaw}' is not valid (use Class, GeneralHandicap or AnyActive)`;
  if (series.rosterMode === "Class" && !(series.allowedClasses || []).length) return `Series ${series.id}: RosterMode Class needs AllowedClasses`;
  return "";
}
const hasHandicapSheet = series => !!(series && series.resolvedFormat && series.handicapTracking === "series" &&
  (series.resolvedFormat.raceSpecs || []).some(x => x.raceType === "handicap"));

/** Series, formats and specs (read fresh each time, they are tiny). */
function loadSeries(db) {
  const specsBy = {};
  for (const sp of db.prepare("SELECT * FROM race_specs ORDER BY sequence, rowid").all()) {
    if (s(sp.active).toUpperCase() === "FALSE" || !s(sp.format_id)) continue;
    let config = {}; try { config = sp.config_json ? JSON.parse(sp.config_json) : {}; } catch (_) {}
    (specsBy[s(sp.format_id)] ||= []).push({ specId: sp.spec_id, formatId: s(sp.format_id), sequence: Number(sp.sequence) || 1,
      raceType: s(sp.race_type || "scratch").toLowerCase(), count: Number(sp.count) || 1, weight: sp.weight === null ? 1.0 : (isFinite(Number(sp.weight)) ? Number(sp.weight) : 1.0), config });
  }
  const formats = {};
  for (const f of db.prepare("SELECT * FROM racing_formats").all()) {
    const id = s(f.format_id); if (!id) continue;
    const wf = s(f.weighting_format).toLowerCase(), part = wf.indexOf("particip") > -1 || wf === "true";
    formats[id] = { formatId: id, name: f.name, description: f.description, active: s(f.active).toUpperCase() !== "FALSE",
      weightingFormat: part ? "participation" : "none", participationWeighting: part,
      scoringSystem: part ? "highpoint" : E.normScoring(f.scoring_system), discardsRule: s(f.discards_rule),
      allowedClassIds: s(f.allowed_class_ids) ? s(f.allowed_class_ids).split(",").map(x => x.trim()).filter(Boolean) : [], raceSpecs: specsBy[id] || [] };
  }
  const byId = {}, list = [];
  for (const r of db.prepare("SELECT * FROM series").all()) {
    const id = s(r.id), name = s(r.series_name); if (!id || !name) continue;
    const allowed = s(r.allowed_classes) ? s(r.allowed_classes).split(",").map(x => x.trim()).filter(Boolean) : [];
    const ser = { id, name, allowedClasses: allowed, className: allowed.length === 1 ? allowed[0] : "", insignia: r.insignia, coordinator: r.coordinator,
      formatId: s(r.format_id), entryRequired: isTrue(r.entry_required), entryType: /boat/i.test(s(r.entry_type)) ? "boat" : "member",
      rosterModeRaw: s(r.roster_mode), rosterMode: normRosterMode(r.roster_mode, allowed), handicapTracking: ["yes", "true", "y", "series"].includes(s(r.handicap_tracking).toLowerCase()) ? "series" : "",   // sheet value is Yes/No (older rows: Series)
      regStatus: s(r.reg_status), eligibleStarters: r.eligible_starters, resolvedFormat: formats[s(r.format_id)] || null, participation: null };
    byId[id.toLowerCase()] = ser; list.push(ser);
  }
  if (!byId[SOCIAL_ID.toLowerCase()]) byId[SOCIAL_ID.toLowerCase()] = socialSeries();     // not listed in seriesList: it is not a registered series
  return { seriesById: byId, seriesList: list, formats };
}

/** Social sailing is scored as plain scratch racing (low point, no discards) unless a series named SOCIAL is set up in the database. */
const SOCIAL_ID = "SOCIAL";
function socialSeries() {
  const fmt = { formatId: "SOCIAL-SCRATCH", name: "Social scratch", active: true, weightingFormat: "none", participationWeighting: false, scoringSystem: "lowpoint",
    discardsRule: "", allowedClassIds: [], raceSpecs: [{ specId: "SOCIAL-1", formatId: "SOCIAL-SCRATCH", sequence: 1, raceType: "scratch", count: 1, weight: 1, config: {} }] };
  return { id: SOCIAL_ID, name: "Social Sailing", allowedClasses: [], className: "Social", insignia: "", coordinator: "", formatId: fmt.formatId, entryRequired: false,
    entryType: "boat", rosterModeRaw: "AnyActive", rosterMode: "AnyActive", handicapTracking: "", regStatus: "", eligibleStarters: null, resolvedFormat: fmt, participation: null, social: true };
}
const isSocialFile = raw => { const t = x => s(x).toLowerCase() === "social"; return !!raw && (t(raw.eventType) || t(raw.className) || t(raw.regattaName)); };

/** A social file is scored in the SOCIAL series: season is the current one and the round number follows the events already scored. */
function asSocial(db, raw, ctx) {
  const mine = db.prepare("SELECT round_no FROM rounds WHERE trim(event_id) = ?").get(s(raw.eventID));
  const next = (db.prepare("SELECT max(round_no) m FROM rounds WHERE series_id = ? AND trim(season) = ?").get(SOCIAL_ID, ctx.season).m || 0) + 1;
  return { ...raw, seriesId: SOCIAL_ID, season: ctx.season, roundNo: mine ? mine.round_no : next, regattaName: "Social Sailing", className: "Social" };
}

/** Participation weighting config for a series (null = normal scoring). Throws if the field size is not set. */
function participationFor(series) {
  const f = series && series.resolvedFormat;
  if (!f || !f.participationWeighting || !series.entryRequired) return null;
  const eligible = Number(series.eligibleStarters);
  if (!(eligible > 0)) throw new Error(`Series '${series.name}' uses participation weighting but Series.EligibleStarters is not set. Use "Update field" or "Freeze field" in Racing Management first.`);
  return { eligible, provisional: s(series.regStatus) !== "Closed" };
}

function loadBase(db) {
  const members = db.prepare("SELECT * FROM members").all();
  const memberIdByName = {};
  members.forEach(m => { if (m.id && m.member_name) memberIdByName[E.normalizeName(m.member_name)] = m.id; });
  const cm = db.prepare("SELECT * FROM class_members").all();
  const boat = (r, hcap) => ({ membername: r.member, sailnumber: r.sail_no, boatId: r.boat_id, hcap, classname: r.class, hull: r.hull_colour, classHcap: r.handicap, ghHcap: r.gh_hcap });
  const classMembersMap = {};
  cm.filter(r => isTrue(r.active)).forEach(r => (classMembersMap[r.class] ||= []).push(boat(r, num(r.handicap) ?? r.handicap)));
  cm.filter(r => isTrue(r.gh)).forEach(r => (classMembersMap["General"] ||= []).push(boat(r, num(r.gh_hcap) ?? r.gh_hcap)));
  const activeBoats = cm.filter(r => isTrue(r.active) && s(r.boat_id)).map(r => boat(r, num(r.handicap) ?? r.handicap));
  return { members, memberIdByName, classMembersMap, activeBoats };
}

function eventGuests(db, eventID) {
  const t = s(eventID); if (!t) return [];
  return db.prepare("SELECT * FROM guest_registrations WHERE trim(event_id) = ?").all(t)
    .filter(r => s(r.hex_key) && s(r.competitor_name))
    .map(r => ({ boatId: "G-" + s(r.hex_key), membername: s(r.competitor_name), sailnumber: s(r.sail_no), hcap: 0, classname: s(r.race_class) || s(r.model),
      hull: s(r.hull_colour) || "white", classHcap: 0, ghHcap: 0, isGuest: true, homeClub: s(r.home_club) || "Guest Club" }));
}

/** The one definition of "who may enter": used by validation, scoring and the boat picker. */
function rosterFor(base, db, series, eventID) {
  const problem = rosterProblem(series); if (problem) throw new Error(problem);
  const map = base.classMembersMap, keyOf = c => Object.keys(map).find(k => k.toLowerCase() === s(c).toLowerCase());
  let boats = [];
  if (series.rosterMode === "AnyActive") { const seen = {}; base.activeBoats.forEach(b => { if (!seen[b.boatId]) { seen[b.boatId] = 1; boats.push(b); } }); }
  else if (series.rosterMode === "GeneralHandicap") boats = map["General"] || [];
  else { const seen = {}; series.allowedClasses.forEach(c => (map[keyOf(c)] || []).forEach(b => { const k = b.boatId + "|" + b.sailnumber; if (!seen[k]) { seen[k] = 1; boats.push(b); } })); }
  if (!eventID) return boats;
  const allowed = (series.allowedClasses || []).map(c => s(c).toLowerCase());
  return boats.concat(eventGuests(db, eventID).filter(g => !allowed.length || allowed.indexOf(s(g.classname).toLowerCase()) > -1));
}

/** Boats in a tracked series start from their SeriesEntries.StartingHandicap. */
function overlayStartingHandicaps(db, series, roster, seasonText) {
  if (!hasHandicapSheet(series)) return roster;
  const rows = db.prepare("SELECT boat_id, starting_handicap, season FROM series_entries WHERE lower(trim(series_id)) = ?").all(series.id.toLowerCase())
    .filter(r => !s(r.season) || s(r.season) === seasonText);
  return roster.map(m => { const hit = s(m.boatId) && rows.find(r => s(r.boat_id) === s(m.boatId)); const st = hit ? num(hit.starting_handicap) : null; return st === null ? m : { ...m, hcap: st }; });
}

/** Round registry check: null when fine, else the rejection text. Also returns status for the writer. */
function checkRound(db, { eventID, seriesId, season: sea, roundNo }) {
  const mine = db.prepare("SELECT round_no FROM rounds WHERE trim(event_id) = ?").get(s(eventID));
  if (mine && Number(mine.round_no) !== Number(roundNo)) return { error: `Event ${eventID} was processed as round ${mine.round_no}, file says ${roundNo}` };
  const clash = db.prepare("SELECT event_id FROM rounds WHERE lower(trim(series_id)) = ? AND trim(season) = ? AND round_no = ? AND trim(event_id) <> ?")
    .get(s(seriesId).toLowerCase(), s(sea), Number(roundNo), s(eventID));
  if (clash) return { error: `Round ${roundNo} of ${seriesId} ${sea} is already held by event ${clash.event_id}` };
  return { status: mine ? "correction" : "new" };
}

/** Everything the engine needs to validate/score a results file, from the database. */
function context(db) {
  const ser = loadSeries(db), base = loadBase(db), sea = season(db);
  return { ...ser, base, season: sea,
    rosterProblem, rosterFor: (series, eventID) => rosterFor(base, db, series, eventID),
    roundCheck: info => (checkRound(db, info).error || null) };
}

/** Throws one error listing every problem; returns { parsed, series } ready to score. */
function prepare(db, raw, ctx = context(db), { checkRounds = true } = {}) {
  const parsed = E.prepareRaw(isSocialFile(raw) ? asSocial(db, raw, ctx) : (raw || {}));
  const c = checkRounds ? ctx : { ...ctx, roundCheck: null };
  const r = E.collectErrors(parsed, c);
  return { parsed, series: r.series, errors: r.errors, ctx };
}

function applySeries(parsed, series) {
  parsed.seriesId = series.id; parsed.seriesName = series.name; parsed.regattaName = series.name;
  parsed.className = series.className || "General"; parsed.allowedClasses = series.allowedClasses; parsed.entryType = series.entryType;
  return parsed;
}

/** Score a results file (nothing is stored). */
function scoreFile(db, parsed, series, ctx) {
  applySeries(parsed, series);
  series.participation = participationFor(series);
  const roster = overlayStartingHandicaps(db, series, ctx.rosterFor(series, parsed.eventID), ctx.season);
  return { roster, ...E.scoreRound(parsed, roster, series) };
}

/** Stores a scored round (replacing an earlier version of the same event) and updates series handicaps. One transaction. */
function saveRound(db, parsed, series, ranked, updatedHandicaps, ctx) {
  const iso = E.isoDate(E.parseDate(parsed.date)), roundNo = Number(parsed.roundNo);
  const n = parsed.entries.length, byBoat = Object.fromEntries(parsed.entries.map(e => [e.boatId, e]));
  const scoreOf = Object.fromEntries(ranked.map(r => [r.boatId, r]));
  return db.transaction(() => {
    db.prepare("DELETE FROM rounds WHERE trim(event_id) = ?").run(s(parsed.eventID));          // cascades to races, results, series_scores
    const roundId = db.prepare(`INSERT INTO rounds (event_id, series_id, season, round_no, regatta_name, regatta_type, class, race_date, processed_date, race_entries, fleet_size, validated, notes)
      VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, 1, ?)`)
      .run(s(parsed.eventID), series.id, ctx.season, roundNo, series.name, parsed.className, iso, new Date().toISOString(), n, Number(parsed.competitorCount) || n, "").lastInsertRowid;
    const raceIns = db.prepare("INSERT INTO races (round_id, race_no) VALUES (?, ?)"), resIns = db.prepare(
      "INSERT INTO results (race_id, boat_id, sail_no, member_name, position, status, points, discard_points) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    const cursor = {};
    parsed.races.forEach((race, i) => {
      const raceId = raceIns.run(roundId, race.raceNumber || i + 1).lastInsertRowid;
      const inRace = (list, id) => (list || []).indexOf(id) > -1;
      ranked.forEach(sc => {
        const id = sc.boatId, e = byBoat[id];
        if (![race.positions, race.dns, race.dnf, race.raceRO].some(l => inRace(l, id))) return;
        const k = cursor[id] = cursor[id] === undefined ? 0 : cursor[id] + 1, p = sc.placements[k], pts = sc.racescore[k];
        resIns.run(raceId, id, e.sailNo, e.member, typeof p === "number" ? p : null, typeof p === "string" ? p : null, pts, sc.discards && sc.discards[k] ? pts : 0);
      });
    });
    const ssIns = db.prepare(`INSERT INTO series_scores (round_id, boat_id, sail_no, member_name, total_points, total_discard, cumulative_points, top3_count)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?)`);
    ranked.forEach(sc => {
      const dsum = sc.racescore.reduce((a, v, k) => a + (sc.discards[k] ? v : 0), 0), top3 = sc.placements.filter(p => typeof p === "number" && p <= 3).length;
      ssIns.run(roundId, sc.boatId, sc.sail, sc.member, Math.round(sc.racescore.reduce((a, v) => a + v, 0) * 100) / 100, Math.round(dsum * 100) / 100, top3);   // total_points is before discards, as in the old Sheets
    });
    if (hasHandicapSheet(series)) syncEntryHandicaps(db, series, updatedHandicaps, ctx);
    rebuildSeriesTotals(db, series, ctx);
    return roundId;
  })();
}

/** current = max(0, starting + adjustments over every round of this series and season). */
function syncEntryHandicaps(db, series, updatedHandicaps, ctx) {
  const adj = {};    // boat -> total, rebuilt from all stored rounds so a corrected round never double-counts
  const rounds = loadRounds(db, series, ctx);
  rounds.forEach(r => r.boats.forEach(b => { adj[b.boatId] = (adj[b.boatId] || 0) + (b.adj || 0); }));
  for (const h of updatedHandicaps) {
    const id = s(h.boatId); if (!id) continue;
    const row = db.prepare("SELECT entry_id, starting_handicap, season FROM series_entries WHERE lower(trim(series_id)) = ? AND trim(boat_id) = ?").all(series.id.toLowerCase(), id)
      .find(r => !s(r.season) || s(r.season) === ctx.season);
    const start = (row && num(row.starting_handicap)) ?? num(h.hcap) ?? 0, cur = E.currentHandicap(start, [adj[id] ?? h.adj ?? 0]);
    if (row) db.prepare("UPDATE series_entries SET starting_handicap = ?, current_handicap = ?, season = ? WHERE entry_id = ?").run(start, cur, ctx.season, row.entry_id);
    else db.prepare("INSERT INTO series_entries (entry_id, series_id, member_id, boat_id, starting_handicap, current_handicap, season, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run("SE-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase(), series.id, ctx.base.memberIdByName[E.normalizeName(h.member)] || "", id, start, cur, ctx.season, new Date().toISOString());
  }
}

/**
 * Round level (series_scores): round_position, net_points, cumulative_points, placing_delta and, for tracked series,
 * hcap_start / hcap_adjust / hcap_end. Overall level (series_entries): series_points (net), gross_points, discard_points,
 * overall_position, rounds_sailed and hcap_movement. Rebuilt from every stored round of the series and season, so a
 * corrected or re-uploaded round never double-counts. Overall rows are updated where an entry exists (always for tracked series).
 */
function rebuildSeriesTotals(db, series, ctx) {
  if (!series || !series.resolvedFormat) return;
  const season = s(ctx.season), sid = series.id.toLowerCase(), tracked = hasHandicapSheet(series), r2 = v => Math.round(v * 100) / 100;
  const rounds = loadRounds(db, series, ctx);
  const entries = db.prepare("SELECT entry_id, boat_id, starting_handicap, season FROM series_entries WHERE lower(trim(series_id)) = ?").all(sid).filter(r => !s(r.season) || s(r.season) === season);
  const entryOf = Object.fromEntries(entries.map(r => [s(r.boat_id), r]));
  const roundIdOf = db.prepare("SELECT id FROM rounds WHERE trim(event_id) = ?");
  const upd = db.prepare("UPDATE series_scores SET round_position = ?, net_points = ?, cumulative_points = ?, placing_delta = ?, hcap_start = ?, hcap_adjust = ?, hcap_end = ? WHERE round_id = ? AND trim(boat_id) = ?");
  const raw = {}, cum = {}, lastRank = {}, boatOf = {};
  for (const r of rounds) {
    const row = roundIdOf.get(s(r.eventId)); if (!row) continue;
    for (const b of r.boats) {
      const id = s(b.boatId), e = tracked ? entryOf[id] : null, st = e ? num(e.starting_handicap) : null;
      cum[id] = r2((cum[id] || 0) + (Number(b.net) || 0));
      const before = raw[id] || 0; raw[id] = before + (b.adj || 0);
      const delta = lastRank[id] === undefined ? null : lastRank[id] - b.rank; lastRank[id] = b.rank;
      upd.run(b.rank, b.net, cum[id], delta,
        st === null ? null : E.currentHandicap(st, [before]), st === null ? null : b.adj || 0, st === null ? null : E.currentHandicap(st, [raw[id]]), row.id, id);
      boatOf[E.normalizeName(b.member) + "|" + s(b.sail)] = boatOf[E.normalizeName(b.member)] = id;
    }
  }
  const ov = E.overall(series, rounds, approvedA9(db, series, { ...ctx, season }));
  const updE = db.prepare("UPDATE series_entries SET series_points = ?, gross_points = ?, discard_points = ?, overall_position = ?, rounds_sailed = ?, hcap_movement = ? WHERE entry_id = ?");
  for (const row of ov.rows) {
    const id = boatOf[E.normalizeName(row.member) + "|" + s(row.sail)] || boatOf[E.normalizeName(row.member)], e = id && entryOf[id];
    if (!e) continue;
    const st = tracked ? num(e.starting_handicap) : null;
    updE.run(row.net, r2(row.net + row.discardSum), row.discardSum, row.rank, row.att, st === null ? null : r2(E.currentHandicap(st, [raw[id] || 0]) - st), e.entry_id);
  }
}

/** Rebuilds the results file (finishing order per race) of a stored round row. null if it has no races. */
function rebuildParsed(db, r) {
    const races = db.prepare("SELECT id, race_no FROM races WHERE round_id = ? ORDER BY race_no").all(r.id);
    const entries = {}, parsedRaces = [];
    for (const race of races) {
      const rows = db.prepare("SELECT * FROM results WHERE race_id = ?").all(race.id), pr = { raceNumber: race.race_no, positions: [], dns: [], dnf: [], raceRO: [] };
      rows.filter(x => x.position).sort((a, b) => a.position - b.position).forEach(x => pr.positions.push(s(x.boat_id)));
      rows.filter(x => !x.position).forEach(x => {
        const st = s(x.status).toUpperCase(), id = s(x.boat_id);
        (st === "DNS" ? pr.dns : st === "RO" ? pr.raceRO : pr.dnf).push(id);   // DSQ scores as DNF
      });
      rows.forEach(x => { entries[s(x.boat_id)] = entries[s(x.boat_id)] || { boatId: s(x.boat_id), sailNo: s(x.sail_no), member: s(x.member_name), className: s(r.class) }; });
      parsedRaces.push(pr);
    }
    if (!parsedRaces.length || !Object.keys(entries).length) return null;
    return { entries: Object.values(entries), races: parsedRaces, competitorCount: Number(r.fleet_size) || Number(r.race_entries) || Object.keys(entries).length };
}

/**
 * Stored rounds of a series and season, re-scored by the engine from the recorded finishing order, so every platform
 * (and the history imported from the old Sheets) is judged by the same rules.
 */
function loadRounds(db, series, ctx) {
  const out = [], fmt = series.resolvedFormat;
  series.participation = participationFor(series);
  for (const r of db.prepare("SELECT * FROM rounds WHERE lower(trim(series_id)) = ? AND trim(season) = ? ORDER BY race_date, round_no").all(series.id.toLowerCase(), s(ctx.season))) {
    const parsed = rebuildParsed(db, r);
    if (!parsed) continue;
    const parsedRaces = parsed.races;
    const res = E.scoreRound(parsed, [], series);
    out.push({ roundNo: Number(r.round_no), date: s(r.race_date).slice(0, 10), eventId: r.event_id, competitorCount: parsed.competitorCount, raceCount: parsedRaces.length,
      boats: res.ranked.map(b => ({ rank: b.rank, gross: b.gross, boatId: b.boatId, member: b.member, sail: b.sail, net: b.net, adj: res.updatedHandicaps.find(h => h.boatId === b.boatId).adj,
        finishes: b.placements.filter(p => typeof p === "number") })) });
  }
  return out;
}

/** Approved RRS A9 average-score requests that apply to this series and season. */
function approvedA9(db, series, ctx) {
  const reqs = db.prepare("SELECT * FROM avg_score_requests WHERE upper(trim(status)) = 'APPROVED'").all(), out = [];
  for (const q of reqs) {
    const rd = db.prepare("SELECT series_id, season, round_no FROM rounds WHERE trim(event_id) = ?").get(s(q.event_id));
    if (!rd || s(rd.series_id).toLowerCase() !== series.id.toLowerCase() || s(rd.season) !== s(ctx.season)) continue;
    const boat = s(q.boat_id) && db.prepare("SELECT sail_no FROM class_members WHERE trim(boat_id) = ?").get(s(q.boat_id));
    out.push({ roundNo: Number(rd.round_no), member: q.member_name, sail: boat ? boat.sail_no : "" });
  }
  return out;
}

/** The series overall table (what the Overall Results sheet showed). */
function standings(db, seriesId, seasonText, ctx = context(db)) {
  const series = ctx.seriesById[s(seriesId).toLowerCase()];
  if (!series) throw new Error("Unknown series " + seriesId);
  if (!series.resolvedFormat) throw new Error(series.name + " has no valid racing format");
  const c = { ...ctx, season: s(seasonText) || ctx.season };
  const rounds = loadRounds(db, series, c);
  return { series: { id: series.id, name: series.name, insignia: series.insignia, entryType: series.entryType }, season: c.season,
    ...E.overall(series, rounds, approvedA9(db, series, c)) };
}

module.exports = { SOCIAL_ID, isSocialFile, asSocial, season, loadSeries, loadBase, rosterFor, rosterProblem, hasHandicapSheet, participationFor, checkRound, context, prepare, applySeries,
  scoreFile, saveRound, loadRounds, rebuildParsed, standings, overlayStartingHandicaps, rebuildSeriesTotals };
