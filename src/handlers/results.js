// Results actions the capture and management pages call. Every score comes from src/scoring/engine.js.
const E = require("../scoring/engine");
const D = require("../scoring/data");
const { checkAccess, audit } = require("../access");

const fail = e => ({ success: false, error: e.message || String(e) });
const guard = fn => (p, c) => { try { return fn(p, c); } catch (e) { return fail(e); } };

/** Score a draft with the official engine; nothing is stored. */
const scorePreview = guard((p, { db }) => {
  const ctx = D.context(db), raw = p.rawData || {}, parsed = E.prepareRaw(D.isSocialFile(raw) ? D.asSocial(db, raw, ctx) : raw);
  const series = ctx.seriesById[String(parsed.seriesId).trim().toLowerCase()];
  if (!series) throw new Error("Unknown series " + parsed.seriesId);
  if (!series.resolvedFormat) throw new Error(series.name + " has no valid racing format");
  D.applySeries(parsed, series);
  series.participation = D.participationFor(series);
  const roster = D.overlayStartingHandicaps(db, series, ctx.rosterFor(series, parsed.eventID), ctx.season);
  return { success: true, status: "success", ...E.preview(parsed, roster, series) };
});

/** The pre-send check: { ok, errors }. */
const validateResults = guard((p, { db }) => {
  const r = D.prepare(db, p.rawData);
  return { success: true, ok: r.errors.length === 0, errors: r.errors };
});

/** Who may enter this event, exactly as the validator judges them (the capture pages' boat picker). */
const getEligibleBoats = guard((p, { db }) => {
  const ctx = D.context(db), sid = String(p.seriesId || "").trim().toLowerCase();
  if (!sid) throw new Error("seriesId is required");
  const series = ctx.seriesById[sid];
  if (!series) throw new Error("unknown seriesId " + p.seriesId);
  const problem = D.rosterProblem(series); if (problem) throw new Error(problem);
  const t = x => String(x == null ? "" : x).trim();
  const boats = ctx.rosterFor(series, p.eventID).map(b => ({ boatId: t(b.boatId), sailNo: t(b.sailnumber), member: t(b.membername), className: t(b.classname),
    hull: b.hull || "", handicap: b.classHcap ?? "", ghHcap: b.ghHcap ?? "", isGuest: !!b.isGuest, homeClub: b.homeClub || "SMMC" }))
    .sort((a, b) => a.member.localeCompare(b.member) || a.sailNo.localeCompare(b.sailNo, undefined, { numeric: true }));
  return { success: true, status: "success", series: { id: series.id, name: series.name, rosterMode: series.rosterMode, allowedClasses: series.allowedClasses, entryType: series.entryType },
    season: ctx.season, generatedAt: Date.now(), boats };
});

/** Score and store one submission row; marks it processed or error. */
function processSubmission(db, user, id, config) {
  const sub = db.prepare("select * from results_submissions where id=?").get(id);
  const fail = msg => { db.prepare("update results_submissions set status='error', error=?, processed_at=? where id=?").run(msg, new Date().toISOString(), id); return { success: true, ok: false, submissionId: id, errors: [msg] }; };
  try {
    const r = D.prepare(db, JSON.parse(sub.payload));
    if (r.errors.length) return fail(r.errors.join("; "));
    const { parsed, series, ctx } = r, round = D.checkRound(db, { eventID: parsed.eventID, seriesId: series.id, season: ctx.season, roundNo: parsed.roundNo });
    const scored = D.scoreFile(db, parsed, series, ctx);
    const roundId = D.saveRound(db, parsed, series, scored.ranked, scored.updatedHandicaps, ctx);
    db.prepare("update results_submissions set status='processed', error=null, event_id=?, round_id=?, processed_at=? where id=?").run(parsed.eventID, roundId, new Date().toISOString(), id);
    const raw = JSON.parse(sub.payload);
    if (raw.raceReport) db.prepare("update rounds set notes = ? where id = ?").run(String(raw.raceReport), roundId);
    require("./calendar").markProcessed(db, parsed.eventID);
    audit(db, user, round.status === "correction" ? "update" : "append", "results", "RaceResultsArchive", parsed.eventID, `${series.name} round ${parsed.roundNo}`, "", `${scored.ranked.length} boats, ${parsed.races.length} races`);
    db.prepare("update results_submissions set arya_status = 'pending', arya_error = null, arya_http = null, arya_sent_at = null where id = ?").run(id);
    require("../arya").queueResults(db, user, id, { parsed, series, ranked: scored.ranked });
    if (config) require("../facebook").enqueueResults(db, config, { eventId: parsed.eventID, regattaName: raw.regattaName || series.name, date: parsed.date || raw.regattaDate, report: raw.raceReport,
      social: D.isSocialFile(raw), postFacebook: !!raw.postFacebook });   // best-effort; skipped when Facebook is not set up   // after everything above; a failure there never undoes the round
    return { success: true, ok: true, submissionId: id, status: round.status, roundId, series: { id: series.id, name: series.name },
      standings: scored.ranked.map(b => ({ rank: b.rank, sailNo: b.sail, member: b.member, net: b.net })) };
  } catch (e) { return fail(String(e.message || e)); }
}

/** Capture pages send the results JSON here; it is stored as a submission, then scored. A repeat for the same event is a correction. */
const saveResultsFile = guard((p, { db, user, config }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "w");
  const raw = typeof p.rawData === "string" ? p.rawData : JSON.stringify(p.rawData || {});
  if (p.fileId) return correctSubmission(db, user, p, raw, config);
  const id = db.prepare("insert into results_submissions (submitted_by, payload) values (?,?)").run(user.email, raw).lastInsertRowid;
  return processSubmission(db, user, Number(id), config);
});

/** Results Management "Fix": the corrected JSON replaces the submission it came from. If it still fails, the submission is left as it was. */
function correctSubmission(db, user, p, raw, config) {
  const row = db.prepare("select * from results_submissions where id=?").get(Number(p.fileId));
  if (!row) return { success: false, error: "Error: Submission not found" };
  if (p.expectedUpdated && String(p.expectedUpdated) !== String(row.processed_at || row.submitted_at))
    return { success: false, error: "Error: This file was changed by someone else. Close it and open it again." };
  db.prepare("update results_submissions set payload=? where id=?").run(raw, row.id);
  const r = processSubmission(db, user, row.id, config);
  if (!r.ok) db.prepare("update results_submissions set payload=?, status=?, error=?, processed_at=? where id=?").run(row.payload, row.status, row.error, row.processed_at, row.id);
  return r;
}

/** Capture page "upload": the results JSON arrives base64 encoded. Scored results are stored and scored now;
 *  abandoned events are only recorded. Social events are scored as scratch racing (series SOCIAL). */
const uploadNew = (p, ctx) => {
  if (p.folder === "documents") return require("./documents").uploadDocument(p, ctx);   // Document Management uploads go to Drive
  try {
    const { db, user } = ctx;
    checkAccess(db, user, "results", "RaceResultsArchive", "w");
    let raw; try { raw = JSON.parse(Buffer.from(String(p.data || ""), "base64").toString("utf8")); } catch (_) { return { success: false, error: "Error: Upload is not valid JSON" }; }
    if (p.folder !== "upload" && raw.eventType !== "Social" || raw.status === "Abandoned") {
      db.prepare("insert into results_submissions (event_id, submitted_by, payload, status, processed_at) values (?,?,?, 'processed', ?)").run(String(raw.eventID || p.id || ""), user.email, JSON.stringify(raw), new Date().toISOString());
      return { success: true, recorded: true };
    }
    const r = saveResultsFile({ rawData: raw }, ctx);
    if (D.isSocialFile(raw) && !r.ok) return { success: true, recorded: true, warning: "Scoring failed, saved for review: " + (r.errors || [r.error]).join("; ") };   // social events are never blocked
    return r.ok ? r : { success: false, error: "Results not processed: " + ((r.errors || [r.error]).join("; ")) };
  } catch (e) { return fail(e); }
};

/** Submissions by status (pending / processed / error), newest first. */
const listSubmissions = guard((p, { db, user }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "r");
  const w = p.status ? "where status=?" : "", a = p.status ? [String(p.status).toLowerCase()] : [];
  const rows = db.prepare(`select id,event_id,submitted_by,submitted_at,status,error,processed_at,round_id from results_submissions ${w} order by id desc limit ?`).all(...a, Math.min(Number(p.limit) || 100, 500));
  return { success: true, rows };
});

const getSubmission = guard((p, { db, user }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "r");
  const row = db.prepare("select * from results_submissions where id=?").get(p.id);
  return row ? { success: true, row: { ...row, payload: JSON.parse(row.payload) } } : { success: false, error: "Error: Submission not found" };
});

/** Re-run a submission (e.g. an error after the roster or rules were fixed). */
const reprocessSubmission = guard((p, { db, user, config }) => {
  checkAccess(db, user, "results", "RaceResultsArchive", "w");
  if (!db.prepare("select 1 from results_submissions where id=?").get(p.id)) return { success: false, error: "Error: Submission not found" };
  return processSubmission(db, user, Number(p.id), config);
});

/** Series overall table for signed-in pages (the public page is /results/series/:id). */
const seriesStandings = guard((p, { db }) => ({ success: true, ...D.standings(db, p.seriesId, p.season) }));

module.exports = { scorePreview, validateResults, getEligibleBoats, saveResultsFile, processResults: saveResultsFile, uploadNew, listSubmissions, getSubmission, reprocessSubmission, seriesStandings };
Object.defineProperty(module.exports, "processSubmission", { value: processSubmission, enumerable: false });   // not a gateway action
