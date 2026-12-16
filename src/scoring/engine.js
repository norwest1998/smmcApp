/**
 * SMMC scoring engine - the ONE copy of every scoring rule (round scoring, ranking, discards, handicaps, participation
 * weighting, series overall, match racing, results-file validation).
 *
 * Pure functions only: no database, no Sheets, no network. The same file runs
 *   - in Node (the smmcApp server),
 *   - in the browser (Home's capture pages load it as <script src=".../racingScores.js"> and get the global RacingScoring),
 *   - in Apps Script (paste it in as a script file; it sets the globals SMMCScoring and RacingScoring).
 * Never edit a copy. Change src/scoring/engine.js, run `npm run engine:export -- <folder>` to refresh the other copies,
 * and check ENGINE_VERSION / `npm run engine:check` shows they are identical.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.SMMCScoring = api; root.RacingScoring = api; }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const ENGINE_VERSION = "1.0.0";

  const NON_SCORING = ["DNS", "DNF", "DSQ"];
  const norm = s => String(s == null ? "" : s).trim().toUpperCase();
  const round2 = n => Math.round(n * 100) / 100;

  function competitors(results) {
    return results.reduce((n, r) => {
      const s = norm(r.status);
      return n + ((s === "DNS" || (!s && Number(r.position) > 0)) ? 1 : 0);
    }, 0);
  }

  function points({ position, status, competitors: c, eligible, weight = 1 }) {
    const E = Number(eligible), C = Number(c), pos = Number(position);
    const w = isFinite(Number(weight)) ? Number(weight) : 1;
    if (!(E > 0) || !(pos > 0) || NON_SCORING.indexOf(norm(status)) > -1) return 0;
    return round2(Math.min(1, C / E) * Math.max(0, E - pos + 1) * w);
  }


  /* ===== Match racing: round robin + knockout ===== */
  const STAGES = ["R32", "R16", "QF", "SF", "F"];
  const sid = x => String(x == null ? "" : x);
  const isDone = m => !!sid(m.winner) && norm(m.status) !== "SCHEDULED";
  const cfgOf = c => { try { return typeof c === "string" ? JSON.parse(c || "{}") : (c || {}); } catch (e) { return {}; } };


  // Stored pointsA/B win (history is not rewritten by config edits); otherwise computed. Byes and sail-offs (TB) score 0.
  function matchPoints(m, cfg = {}) {
    if (!isDone(m) || norm(m.status) === "BYE" || norm(m.stage) === "TB") return { a: 0, b: 0 };
    if (sid(m.pointsA) !== "" && sid(m.pointsB) !== "") return { a: Number(m.pointsA), b: Number(m.pointsB) };
    const win = cfg.win ?? 10, lose = cfg.lose ?? 0, w = sid(m.winner);
    return { a: sid(m.memberA) === w ? win : lose, b: sid(m.memberB) === w ? win : lose };
  }

  // Circle-method pairings. Returns [{round, a, b}]
  function rrSchedule(ids, cycles = 1) {
    const p = ids.map(sid); if (p.length % 2) p.push(null);
    const n = p.length, rounds = [];
    for (let r = 0; r < n - 1; r++) {
      const m = [];
      for (let i = 0; i < n / 2; i++) { const a = p[i], b = p[n - 1 - i]; if (a != null && b != null) m.push([a, b]); }
      rounds.push(m);
      p.splice(1, 0, p.pop());
    }
    const out = [];
    for (let c = 0; c < cycles; c++)
      rounds.forEach((m, r) => m.forEach(([a, b]) => out.push({ round: c * rounds.length + r + 1, a: c % 2 ? b : a, b: c % 2 ? a : b })));
    return out;
  }

  // Standings. Ties on points: head-to-head (TB sail-off > completed > forfeit), recursive on sub-groups,
  // then coordinator override (overrides[id] = 1..n). Anything still level is reported in `unresolved`.
  function roundRobinTable(matches, cfg = {}, ids = [], overrides = {}) {
    const R = {}, get = i => R[sid(i)] || (R[sid(i)] = { id: sid(i), played: 0, wins: 0, points: 0 });
    ids.forEach(get);
    matches.filter(m => norm(m.stage) === "RR" && isDone(m)).forEach(m => {
      const p = matchPoints(m, cfg), A = get(m.memberA), B = get(m.memberB);
      A.played++; B.played++; A.points += p.a; B.points += p.b;
      (sid(m.winner) === sid(m.memberA) ? A : B).wins++;
    });
    const key = (a, b) => [sid(a), sid(b)].sort().join("|");
    const pri = m => norm(m.stage) === "TB" ? 3 : norm(m.status) === "COMPLETED" ? 2 : 1;
    const meet = {};
    matches.filter(m => ["RR", "TB"].includes(norm(m.stage)) && isDone(m)).forEach(m => {
      const k = key(m.memberA, m.memberB); if (!meet[k] || pri(m) >= pri(meet[k])) meet[k] = m;
    });
    const unresolved = [];
    const split = g => {
      if (g.length < 2) return g;
      const w = {}; g.forEach(i => w[i] = 0);
      for (let x = 0; x < g.length; x++) for (let y = x + 1; y < g.length; y++) { const m = meet[key(g[x], g[y])]; if (m) w[sid(m.winner)]++; }
      const buckets = [...new Set(Object.values(w))].sort((a, b) => b - a).map(v => g.filter(i => w[i] === v));
      if (buckets.length === 1) {
        if (g.every(i => Number(overrides[i]) > 0)) return g.slice().sort((a, b) => overrides[a] - overrides[b]);
        unresolved.push(g); return g;
      }
      return buckets.flatMap(split);
    };
    const byPts = {}; Object.values(R).forEach(r => (byPts[r.points] = byPts[r.points] || []).push(r.id));
    const order = Object.keys(byPts).map(Number).sort((a, b) => b - a).flatMap(p => split(byPts[p]));
    const tied = new Set(unresolved.flat());
    return { rows: order.map((id, i) => ({ ...R[id], rank: i + 1, tied: tied.has(id) })), unresolved };
  }

  const bracketSize = n => { let s = 2; while (s < n) s *= 2; return s; };
  const stageNames = size => STAGES.slice(-Math.log2(size));
  const seedOrder = size => { let o = [1]; while (o.length < size) { const n = o.length * 2; o = o.flatMap(s => [s, n + 1 - s]); } return o; };

  // seeds = member ids ordered by rank. Top seeds get byes when seeds.length isn't a power of 2.
  function knockoutFirstRound(seeds) {
    const size = bracketSize(seeds.length), ord = seedOrder(size), stage = stageNames(size)[0], out = [];
    for (let i = 0; i < size; i += 2) {
      const a = seeds[ord[i] - 1], b = seeds[ord[i + 1] - 1], bye = a == null || b == null;
      out.push({ stage, round: 1, matchNo: i / 2 + 1, memberA: a ?? "", memberB: b ?? "",
                 winner: bye ? sid(a ?? b) : "", status: bye ? "bye" : "scheduled" });
    }
    return out;
  }

  // Winners of match 2k-1 and 2k meet in match k of the next stage; null until the stage is complete.
  function knockoutNext(stageMatches, nextStage) {
    const s = stageMatches.slice().sort((x, y) => Number(x.matchNo) - Number(y.matchNo));
    if (!s.length || s.some(m => !sid(m.winner))) return null;
    const out = [];
    for (let i = 0; i < s.length; i += 2)
      out.push({ stage: nextStage, round: 1, matchNo: i / 2 + 1, memberA: sid(s[i].winner), memberB: sid(s[i + 1].winner), winner: "", status: "scheduled" });
    return out;
  }

  function seriesTotals(matches, rrCfg = {}, koCfg = {}) {
    const t = {};
    matches.forEach(m => {
      const p = matchPoints(m, norm(m.stage) === "RR" ? rrCfg : koCfg);
      if (sid(m.memberA)) t[sid(m.memberA)] = (t[sid(m.memberA)] || 0) + p.a;
      if (sid(m.memberB)) t[sid(m.memberB)] = (t[sid(m.memberB)] || 0) + p.b;
    });
    return t;
  }

  function champion(matches) {
    const f = matches.find(m => norm(m.stage) === "F" && sid(m.winner)); if (!f) return null;
    return { winner: sid(f.winner), runnerUp: sid(f.winner) === sid(f.memberA) ? sid(f.memberB) : sid(f.memberA) };
  }

  // Final places: Final winner 1, runner-up 2, then losers of each earlier knockout stage share the next place
  // (SF losers 3=, QF losers 5=, ...), then everyone else in round-robin order. Returns [{id, place}].
  function placings(matches, table) {
    const out = [], placed = new Set(), add = (ids, place) => ids.forEach(id => { if (id && !placed.has(id)) { placed.add(id); out.push({ id, place }); } });
    const c = champion(matches);
    if (c) {
      add([c.winner], 1); add([c.runnerUp], 2);
      STAGES.slice(0, -1).reverse().forEach(st => {
        const losers = matches.filter(m => norm(m.stage) === st && isDone(m) && norm(m.status) !== "BYE")
          .map(m => sid(m.winner) === sid(m.memberA) ? sid(m.memberB) : sid(m.memberA));
        add(losers, placed.size + 1);
      });
    }
    (table && table.rows || []).forEach(r => add([r.id], placed.size + 1));
    return out;
  }


  /* ===== Basics ===== */
  const s = x => String(x == null ? "" : x).trim();
  const lc = x => s(x).toLowerCase();
  const asList = v => Array.isArray(v) ? v : (s(v) === "" ? [] : [v]);
  const normalizeName = n => lc(n);
  const normScoring = v => (String(v || "lowpoint").toLowerCase().replace(/[^a-z]/g, "") === "highpoint" ? "highpoint" : "lowpoint");
  const isHighPoint = v => normScoring(v) === "highpoint";
  const entryKey = (entryType, member, sail) => lc(entryType) === "boat" ? normalizeName(member) + "|" + s(sail) : normalizeName(member);

  /** Discards allowed after raceCount races: {"thresholds":[4]} | {"drop":2,"after":8} | "4, 8, 16" | blank = club default. */
  function discardCount(raceCount, rule) {
    const r = s(rule);
    if (r.charAt(0) === "{") {
      try {
        const o = JSON.parse(r);
        if (Array.isArray(o.thresholds)) return o.thresholds.map(Number).filter(n => n > 0 && raceCount >= n).length;
        if (o.drop !== undefined) return raceCount >= (Number(o.after) || 1) ? (Number(o.drop) || 0) : 0;
      } catch (e) { return 0; }
    }
    if (!r) return raceCount < 4 ? 0 : raceCount < 8 ? 1 : 2 + Math.floor((raceCount - 8) / 8);
    const t = r.split(",").map(v => Number(v.trim())).filter(v => !isNaN(v) && v > 0).sort((a, b) => a - b);
    let drops = 0;
    for (let i = 0; i < t.length; i++) { if (raceCount >= t[i]) drops = i + 1; else break; }
    return drops;
  }

  const adjustmentBracket = n => n < 4 ? "<4" : n < 7 ? "<7" : n < 13 ? "<13" : "13+";

  /** Handicap adjustment for a finishing position in a handicap race. */
  function hcapAdjustment({ position, competitorCount, raceSpec }) {
    if (!raceSpec || raceSpec.raceType !== "handicap") return 0;
    const c = raceSpec.config || {};
    const tokens = Array.isArray(c.positions) ? c.positions.map(t => s(t)) : s(c.formula || "1, 2, 3, 4, n, L-2, L-1, L").split(",").map(x => x.trim());
    const key = adjustmentBracket(competitorCount);
    const raw = (c.brackets && c.brackets[key] !== undefined) ? c.brackets[key] : c[key];
    if (raw === undefined || raw === null || raw === "") return 0;
    const values = (Array.isArray(raw) ? raw : String(raw).split(",")).map(Number);
    const hits = [];
    tokens.forEach((t, i) => {
      const m = /^L(?:-(\d+))?$/i.exec(t);
      if (t === String(position) || (m && competitorCount - Number(m[1] || 0) === position)) hits.push(i);
    });
    if (!hits.length) { const ni = tokens.findIndex(t => t.toLowerCase() === "n"); hits.push(ni !== -1 ? ni : Math.min(4, tokens.length - 1)); }
    const nz = hits.map(i => Number(values[i]) || 0).filter(v => v !== 0);
    return nz.length ? nz[nz.length - 1] : 0;
  }

  function expandRaceSpecs(raceSpecs, totalRaces) {
    const out = [];
    for (const spec of raceSpecs) {
      for (let i = 0; i < (spec.count || 1); i++) { out.push(spec); if (out.length === totalRaces) break; }
      if (out.length === totalRaces) break;
    }
    while (out.length < totalRaces) out.push(raceSpecs[raceSpecs.length - 1] || { raceType: "scratch", weight: 1.0, config: {} });
    return out;
  }

  /** Net score and discard flags. Low-point drops the highest scores, high-point the lowest. */
  function netWithDiscards(raceScores, discards, scoringSystem) {
    const high = isHighPoint(scoringSystem), r2 = n => Math.round(n * 100) / 100;
    const gross = r2(raceScores.reduce((a, b) => a + b, 0));
    const idx = raceScores.map((score, index) => ({ score, index })).sort((a, b) => high ? a.score - b.score : b.score - a.score);
    const flags = new Array(raceScores.length).fill(false);
    let sum = 0;
    for (let i = 0; i < Math.min(discards, idx.length); i++) { flags[idx[i].index] = true; sum += idx[i].score; }
    return { gross, net: r2(gross - sum), discardSum: r2(sum), discardFlags: flags };
  }

  /* ===== Round scoring (keyed by boatId) ===== */
  /**
   * parsed: { races:[{positions,dns,dnf,raceRO}], entries:[{boatId,sailNo,member}], competitorCount }
   * roster: [{boatId, hcap}]   series: { name, resolvedFormat:{scoringSystem,discardsRule,raceSpecs}, participation:null|{eligible,provisional} }
   */
  function buildScores(parsed, roster, series) {
    const fmt = series.resolvedFormat, entries = parsed.entries || [];
    if (!entries.length) throw new Error("buildScores: no entries for " + series.name);
    const raceData = parsed.races || [], raceCount = raceData.length;
    const competitorCount = Number(parsed.competitorCount) || entries.length;
    const scoringSystem = normScoring(fmt.scoringSystem), participation = series.participation || null;
    const specs = expandRaceSpecs(fmt.raceSpecs || [], raceCount);
    const rosterBy = {}, entryBy = {};
    (roster || []).forEach(m => { rosterBy[s(m.boatId)] = m; });
    entries.forEach(e => { entryBy[s(e.boatId)] = e; });
    const ids = new Set();
    raceData.forEach(r => [r.positions, r.dns, r.dnf, r.raceRO].forEach(l => asList(l).forEach(id => { if (s(id)) ids.add(s(id)); })));
    const res = {};
    ids.forEach(id => {
      const e = entryBy[id], m = rosterBy[id];
      if (!e) throw new Error(`Boat ${id} raced but is not in entries`);
      res[id] = { boatId: id, sail: s(e.sailNo), member: s(e.member), hcap: m ? m.hcap : 0, adj: 0, placements: [], racescore: [], gross: 0, net: 0 };
    });
    raceData.forEach((race, rIdx) => {
      const spec = specs[rIdx], weight = spec.weight || 1.0, isHcap = spec.raceType === "handicap";
      const positions = asList(race.positions).map(s), dns = asList(race.dns).map(s).filter(Boolean);
      const dnf = asList(race.dnf).map(s).filter(Boolean), ro = asList(race.raceRO).map(s).filter(Boolean);
      const raceCompetitors = positions.length + dns.length, defaultPenalty = competitorCount + 1;
      const penalty = scoringSystem === "highpoint" ? 0 : defaultPenalty * weight;
      positions.forEach((id, i) => {
        const position = i + 1;
        res[id].placements.push(position);
        res[id].racescore.push(participation
          ? points({ position, competitors: raceCompetitors, eligible: participation.eligible, weight })
          : (scoringSystem === "highpoint" ? Math.max(1, competitorCount - position + 1) : position) * weight);
        if (isHcap) res[id].adj += hcapAdjustment({ position, competitorCount: positions.length + dnf.length, raceSpec: spec });
      });
      dns.forEach(id => { if (res[id]) { res[id].placements.push("DNS"); res[id].racescore.push(penalty); } });
      dnf.forEach(id => { if (res[id]) { res[id].placements.push("DNF"); res[id].racescore.push(penalty); } });
      ro.forEach(id => {
        if (!res[id]) return;
        const others = res[id].racescore.filter(x => typeof x === "number" && (!participation || x > 0));
        let avg;
        if (others.length) { const mean = others.reduce((a, b) => a + b, 0) / others.length; avg = participation ? Math.round(mean * 100) / 100 : Math.round(mean); }
        else if (participation) avg = points({ position: Math.ceil(raceCompetitors / 2), competitors: raceCompetitors, eligible: participation.eligible, weight });
        else avg = Math.round(defaultPenalty / 2) * weight;
        res[id].placements.push("RO"); res[id].racescore.push(avg);
      });
    });
    const drops = discardCount(raceCount, fmt.discardsRule), scores = Object.values(res);
    scores.forEach(sc => { const n = netWithDiscards(sc.racescore, drops, scoringSystem); sc.gross = n.gross; sc.net = n.net; sc.discards = n.discardFlags; });
    return { scores, updatedHandicaps: scores.map(r => ({ member: r.member, sail: r.sail, boatId: r.boatId, hcap: r.hcap, adj: r.adj })), activeRaceSpecs: specs, series: participation };
  }

  /* ===== Ranking (RRS Appendix A8) ===== */
  const placeKey = p => (typeof p === "number" && !isNaN(p)) ? p : (p === "RO" ? 999 : 1000);
  function compareCompetitors(a, b, system) {
    if (a.net !== b.net) return system === "highpoint" ? b.net - a.net : a.net - b.net;
    const ap = a.placements.map(placeKey).sort((x, y) => x - y), bp = b.placements.map(placeKey).sort((x, y) => x - y);
    for (let i = 0; i < Math.min(ap.length, bp.length); i++) if (ap[i] !== bp[i]) return ap[i] - bp[i];
    for (let i = Math.min(a.placements.length, b.placements.length) - 1; i >= 0; i--) {
      const x = placeKey(a.placements[i]), y = placeKey(b.placements[i]);
      if (x !== y) return x - y;
    }
    return 0;
  }
  function rankScores(scoreMap, system = "lowpoint") {
    const ranked = [...scoreMap].sort((a, b) => compareCompetitors(a, b, system));
    if (ranked.length) ranked[0].rank = 1;
    for (let i = 1; i < ranked.length; i++) ranked[i].rank = compareCompetitors(ranked[i - 1], ranked[i], system) === 0 ? ranked[i - 1].rank : i + 1;
    return ranked;
  }

  /** Score and rank one round. */
  function scoreRound(parsed, roster, series) {
    const built = buildScores(parsed, roster, series);
    return { ...built, ranked: rankScores(built.scores, series.resolvedFormat.scoringSystem) };
  }

  /** What the capture pages show before a file is sent: same engine, nothing stored. */
  function preview(parsed, roster, series) {
    const fmt = series.resolvedFormat;
    if (!(parsed.races || []).length) return { series: { id: series.id, name: series.name }, standings: [] };
    const r = scoreRound(parsed, roster, series);
    const inRace = (race, id) => [race.positions, race.dns, race.dnf, race.raceRO].some(l => (l || []).indexOf(id) > -1);
    const standings = r.ranked.map(sc => {
      let k = 0;
      const races = parsed.races.map((race, i) => {
        const n = race.raceNumber || i + 1;
        if (!inRace(race, sc.boatId)) return { race: n, points: null, code: "BYE", discarded: false };
        const p = sc.placements[k], pts = sc.racescore[k], d = !!(sc.discards && sc.discards[k]);
        k++;
        return { race: n, points: pts, code: typeof p === "string" ? p : null, discarded: d };
      });
      return { rank: sc.rank, boatId: sc.boatId, sailNo: sc.sail, member: sc.member, gross: sc.gross, net: sc.net, adj: sc.adj || 0, races };
    });
    return { series: { id: series.id, name: series.name }, scoringSystem: normScoring(fmt.scoringSystem), discards: discardCount(parsed.races.length, fmt.discardsRule), standings };
  }

  /* ===== Results-file validation ===== */
  function prepareRaw(raw) {
    return {
      eventID: s(raw.eventID), date: raw.regattaDate, startTime: raw.startTime, endTime: raw.endTime,
      seriesId: s(raw.seriesId || raw.series), roundNo: raw.roundNo, season: s(raw.season), regattaName: raw.regattaName,
      className: raw.className, formatId: raw.formatId, competitorCount: raw.competitorCount,
      entries: (raw.entries || []).map(e => ({ ...e, boatId: s(e.boatId), sailNo: s(e.sailNo), member: s(e.member), className: s(e.className) })),
      raceReport: raw.raceReport || `Race results for ${raw.regattaName} sailed on the ${raw.regattaDate}`,
      races: (raw.races || []).map(r => ({ ...r, positions: asList(r.positions).map(s), dns: asList(r.dns).map(s), dnf: asList(r.dnf).map(s), raceRO: asList(r.raceRO).map(s) })),
    };
  }
  const pad2 = n => String(n).padStart(2, "0");
  /** Accepts dd/MM/yyyy (the results file), yyyy-MM-dd or a Date. Returns { y, m, d } or throws. */
  function parseDate(v) {
    let y, m, d, x;
    if (v instanceof Date && !isNaN(v)) { y = v.getFullYear(); m = v.getMonth() + 1; d = v.getDate(); }
    else if ((x = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s(v)))) { d = +x[1]; m = +x[2]; y = +x[3]; }
    else if ((x = /^(\d{4})-(\d{2})-(\d{2})/.exec(s(v)))) { y = +x[1]; m = +x[2]; d = +x[3]; }
    else throw new Error("Date must be dd/MM/yyyy: " + v);
    const t = new Date(y, m - 1, d);
    if (t.getMonth() !== m - 1 || t.getDate() !== d) throw new Error("Invalid date: " + v);
    return { y, m, d };
  }
  const fmtDate = ({ y, m, d }) => `${pad2(d)}/${pad2(m)}/${y}`;
  const isoDate = ({ y, m, d }) => `${y}-${pad2(m)}-${pad2(d)}`;

  /**
   * ctx: { seriesById, rosterFor(series, eventID) -> boats, season, rosterProblem(series) -> text, roundCheck({eventID,seriesId,season,roundNo}) -> error text | null }
   * Returns { errors, series }. Sets parsed.date (dd/MM/yyyy).
   */
  function collectErrors(parsed, ctx) {
    const err = [];
    const series = ctx.seriesById[lc(parsed.seriesId)];
    if (!s(parsed.seriesId)) err.push("seriesId missing");
    else if (!series) err.push("unknown seriesId " + parsed.seriesId);
    else if (!series.resolvedFormat) err.push("series has no valid format");
    else {
      new Set(series.resolvedFormat.raceSpecs.map(sp => sp.raceType).filter(t => ["scratch", "handicap"].indexOf(t) < 0)).forEach(t => err.push("unsupported race type: " + t));
      const rp = ctx.rosterProblem ? ctx.rosterProblem(series) : ""; if (rp) err.push(rp);
    }
    if (!s(parsed.eventID)) err.push("eventID missing");
    const rn = Number(parsed.roundNo);
    if (!Number.isInteger(rn) || rn < 1) err.push("roundNo invalid: " + parsed.roundNo);
    if (s(parsed.season) !== ctx.season) err.push(`season '${parsed.season}' is not the current season '${ctx.season}'`);
    try { parsed.date = fmtDate(parseDate(parsed.date)); } catch (e) { err.push(e.message); }
    const entries = parsed.entries || [], byBoat = {};
    if (!entries.length) err.push("no entries");
    entries.forEach((e, i) => {
      const n = `Entry ${i + 1}` + (s(e.member) ? ` (${s(e.member)})` : "");
      if (!s(e.boatId)) err.push(n + ": boatId is blank");
      if (!s(e.sailNo)) err.push(n + ": sailNo is blank");
      if (!s(e.member)) err.push(n + ": member is blank");
      if (!s(e.className)) err.push(n + ": className is blank");
      if (s(e.boatId)) { if (byBoat[s(e.boatId)]) err.push(`${n}: boatId ${s(e.boatId)} is duplicated`); byBoat[s(e.boatId)] = e; }
    });
    if (series && !(ctx.rosterProblem && ctx.rosterProblem(series))) {
      const roster = {};
      ctx.rosterFor(series, parsed.eventID).forEach(b => { roster[s(b.boatId)] = b; });
      const allowed = (series.allowedClasses || []).map(lc);
      Object.keys(byBoat).forEach(id => {
        const e = byBoat[id], b = roster[id], n = `Boat ${id} (${s(e.member)})`;
        if (!b) { err.push(`${n}: not in the ${series.name} roster` + (id.indexOf("G-") === 0 ? " (guest is not registered for this event)" : "")); return; }
        if (s(b.sailnumber) !== s(e.sailNo)) err.push(`${n}: sail ${s(e.sailNo)} differs from master data (${s(b.sailnumber)})`);
        if (normalizeName(b.membername) !== normalizeName(e.member)) err.push(`${n}: member differs from master data (${s(b.membername)})`);
        if (allowed.length && allowed.indexOf(lc(e.className)) < 0) err.push(`${n}: class ${s(e.className)} is not allowed in ${series.name}`);
      });
    }
    const races = parsed.races || [];
    if (!races.length) err.push("no races");
    const seen = {}, perRace = [];
    races.forEach((r, i) => {
      const n = "Race " + (r.raceNumber || i + 1), pos = r.positions || [], dns = r.dns || [], dnf = r.dnf || [], ro = r.raceRO || [];
      if (!pos.length) err.push(n + ": no finishers");
      const all = pos.concat(dns, dnf);
      all.concat(ro).forEach(id => { if (!id) err.push(n + ": blank boatId"); else if (!byBoat[id]) err.push(`${n}: boatId ${id} is not in entries`); else seen[id] = true; });
      new Set(all.filter((id, k) => id && all.indexOf(id) !== k)).forEach(id => err.push(`${n}: boatId ${id} is listed more than once`));
      perRace.push({ n, set: new Set(all.concat(ro).filter(Boolean)) });
    });
    Object.keys(seen).forEach(id => perRace.forEach(pr => {
      if (!pr.set.has(id)) err.push(`${pr.n}: ${s(byBoat[id].member)} (boat ${id}) is missing - list as DNS if it did not start`);
    }));
    if (!err.length && ctx.roundCheck) { const m = ctx.roundCheck({ eventID: parsed.eventID, seriesId: series.id, season: ctx.season, roundNo: rn }); if (m) err.push(m); }
    return { errors: Array.from(new Set(err)), series };
  }

  /* ===== Series overall (what the Overall Results sheet held) ===== */
  /** Score a round gets for a boat that did not sail it. */
  function dncValue(series, competitorCount, raceCount) {
    const fmt = series.resolvedFormat;
    if (isHighPoint(fmt.scoringSystem)) return 0;
    const drops = discardCount(raceCount, fmt.discardsRule);
    const kept = expandRaceSpecs(fmt.raceSpecs || [], raceCount).map(x => x.weight || 1).sort((a, b) => b - a).slice(drops).reduce((a, b) => a + b, 0);
    return ((Number(competitorCount) || 0) + 1) * kept;
  }

  /** RRS A9: average of the boat's other rounds that it sailed, after discards. */
  function a9Average(row, dnc, target, discards, system) {
    const high = isHighPoint(system), ok = [];
    row.forEach((v, i) => { if (i !== target && typeof v === "number" && (high ? v > dnc[i] : v < dnc[i])) ok.push(v); });
    if (!ok.length) return Number(dnc[target]) || 0;
    return Math.round((netWithDiscards(ok, discards, system).net / ok.length) * 100) / 100;
  }

  function rankOverall(rows, high) {
    const dir = high ? -1 : 1;
    const cmp = (a, b) => {
      if (a.net !== b.net) return dir * (a.net - b.net);
      const as = [...a.rounds].sort((x, y) => dir * (x - y)), bs = [...b.rounds].sort((x, y) => dir * (x - y));
      for (let i = 0; i < Math.min(as.length, bs.length); i++) if (as[i] !== bs[i]) return dir * (as[i] - bs[i]);
      for (let i = a.rounds.length - 1; i >= 0; i--) if (a.rounds[i] !== b.rounds[i]) return dir * (a.rounds[i] - b.rounds[i]);
      const x = a.tb || [], y = b.tb || [];
      for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (y[i] || 0) - (x[i] || 0); if (d) return d; }
      return 0;
    };
    const order = rows.map((r, i) => i).sort((i, j) => cmp(rows[i], rows[j]) || i - j), ranks = new Array(rows.length);
    order.forEach((idx, pos) => { ranks[idx] = pos > 0 && cmp(rows[order[pos - 1]], rows[idx]) === 0 ? ranks[order[pos - 1]] : pos + 1; });
    return ranks;
  }

  /**
   * rounds: [{ roundNo, date (yyyy-MM-dd), competitorCount, raceCount, boats:[{ member, sail, net, finishes:[1,2,...] }] }]
   * a9: [{ roundNo, member, sail }] approved average-score requests
   * Returns { rounds:[{roundNo,date,dnc}], discards, rows:[{ rank, sail, member, att, net, discardSum, scores:[...], avg:[bool] }] }.
   */
  function overall(series, rounds, a9 = []) {
    const fmt = series.resolvedFormat, high = isHighPoint(fmt.scoringSystem), et = series.entryType;
    const rs = rounds.slice().sort((a, b) => (s(a.date) < s(b.date) ? -1 : s(a.date) > s(b.date) ? 1 : a.roundNo - b.roundNo));
    const meta = rs.map(r => ({ roundNo: r.roundNo, date: r.date, dnc: dncValue(series, r.competitorCount, r.raceCount) }));
    const discards = discardCount(rs.length, fmt.discardsRule);
    const rowsBy = new Map();
    rs.forEach(r => r.boats.forEach(b => { const k = entryKey(et, b.member, b.sail); if (!rowsBy.has(k)) rowsBy.set(k, { member: b.member, sail: b.sail }); }));
    const keys = [...rowsBy.keys()];
    const base = keys.map(k => rs.map((r, j) => { const b = r.boats.find(x => entryKey(et, x.member, x.sail) === k); return b ? b.net : meta[j].dnc; }));
    const grid = base.map(row => row.slice()), avg = base.map(row => row.map(() => false));
    a9.forEach(req => {
      const j = rs.findIndex(r => r.roundNo === Number(req.roundNo));
      if (j < 0) return;
      keys.forEach((k, i) => {
        const e = rowsBy.get(k);
        if (normalizeName(e.member) !== normalizeName(req.member)) return;
        if (lc(et) === "boat" && s(req.sail) && s(req.sail) !== s(e.sail)) return;
        grid[i][j] = a9Average(base[i], meta.map(m => m.dnc), j, discards, fmt.scoringSystem); avg[i][j] = true;
      });
    });
    const rows = keys.map((k, i) => {
      let att = 0; const valid = [];
      grid[i].forEach((v, j) => { if (typeof v !== "number") return; if (high ? v > meta[j].dnc : v < meta[j].dnc) att++; valid.push(v); });
      const n = netWithDiscards(valid, discards, fmt.scoringSystem), tb = [];
      rs.forEach(r => { const b = r.boats.find(x => entryKey(et, x.member, x.sail) === k); (b ? b.finishes || [] : []).forEach(p => { if (p > 0) tb[p - 1] = (tb[p - 1] || 0) + 1; }); });
      return { ...rowsBy.get(k), att, net: n.net, discardSum: n.discardSum, scores: grid[i], avg: avg[i], drops: n.discardFlags, rounds: grid[i].filter(v => typeof v === "number"), tb };
    });
    const ranks = rankOverall(rows, high);
    rows.forEach((r, i) => { r.rank = ranks[i]; });
    rows.sort((a, b) => a.rank - b.rank);
    rows.forEach(r => { delete r.rounds; delete r.tb; });
    return { rounds: meta, discards, scoringSystem: normScoring(fmt.scoringSystem), rows };
  }

  /** Handicap tracking: current = max(0, starting + sum of adjustments). */
  const currentHandicap = (starting, adjustments) => Math.max(0, (Number(starting) || 0) + adjustments.filter(v => typeof v === "number").reduce((a, b) => a + b, 0));

  return { ENGINE_VERSION, competitors, points, STAGES, cfgOf, matchPoints, rrSchedule, roundRobinTable, bracketSize, stageNames, knockoutFirstRound, knockoutNext, seriesTotals, champion, placings, normScoring, isHighPoint, entryKey, normalizeName, discardCount, hcapAdjustment, expandRaceSpecs, netWithDiscards, buildScores, rankScores, scoreRound, preview,
    prepareRaw, parseDate, fmtDate, isoDate, collectErrors, dncValue, a9Average, overall, currentHandicap };
});
