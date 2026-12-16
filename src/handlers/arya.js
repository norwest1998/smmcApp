const arya = require('../arya');
const getEvent = (db, key) => db.prepare('SELECT * FROM events WHERE trim(hex_key) = ?').get(String(key ?? '').trim());

async function aryaPushEvent(p, ctx) {
  try {
    const ev = getEvent(ctx.db, p.hexKey);
    return ev ? await arya.pushEvent(ctx, ev, { ...(p.status === 'draft' ? { status: 'draft' } : {}), ...(p.payload && typeof p.payload === 'object' ? { override: p.payload } : {}) }) : { success: false, error: 'Error: event not found' };
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
async function aryaSetStatus(p, ctx) {   // status: published | cancelled | cancelled_hidden
  try {
    const ev = getEvent(ctx.db, p.hexKey);
    return ev ? await arya.setStatus(ctx, ev, p.status) : { success: false, error: 'Error: event not found' };
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
async function aryaSyncEvents(p, ctx) {
  try { return await arya.syncEvents(ctx, { season: p.season, fromDate: p.fromDate }); } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
const statusOf = (db, eventId) => db.prepare('SELECT * FROM arya_results WHERE event_id = ?').get(String(eventId ?? '').trim().toLowerCase());
// The stored round of an event, rebuilt and re-scored by the engine. A round imported from the old Sheets has no
// submission; then the upload still works but its outcome is only in the audit log (sub is null).
function storedRound(ctx, p) {
  const D = require('../scoring/data'), E = require('../scoring/engine'), db = ctx.db;
  let sub = p.submissionId ? db.prepare('SELECT * FROM results_submissions WHERE id = ?').get(Number(p.submissionId)) : null;
  const key = String((sub && sub.event_id) || p.hexKey || '').trim();
  if (!sub && key) sub = db.prepare("SELECT * FROM results_submissions WHERE lower(trim(event_id)) = lower(?) AND status = 'processed' AND round_id IS NOT NULL ORDER BY id DESC").get(key) || null;
  const round = key && db.prepare('SELECT * FROM rounds WHERE lower(trim(event_id)) = lower(?)').get(key);
  if (!round) throw new Error('no stored round for event ' + key + (db.prepare("SELECT 1 FROM results_submissions WHERE lower(trim(event_id)) = lower(?)").get(key) ? ' (it was only recorded, not scored)' : ' (Results shows Processed, but no round was saved for it)'));
  const series = D.context(db).seriesById[String(round.series_id).trim().toLowerCase()], parsed = series && D.rebuildParsed(db, round);
  if (!parsed) throw new Error('round cannot be rebuilt');
  parsed.eventID = round.event_id; parsed.date = round.race_date; D.applySeries(parsed, series); series.participation = D.participationFor(series);
  return { sub, round: { parsed, series, ranked: E.scoreRound(parsed, [], series).ranked } };
}
// Which events have a stored round and whether their results are on ARYA. { rows: [{ k: lower event id, s: status, e: error, t: time }] }
function aryaResultsStatus(p, { db }) {
  try { return { success: true, rows: db.prepare("SELECT lower(trim(r.event_id)) k, a.arya_status s, a.arya_error e, a.arya_sent_at t FROM rounds r LEFT JOIN arya_results a ON a.event_id = lower(trim(r.event_id))").all() }; }
  catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
// What would be sent to the results API for an event's stored round. Sends nothing.
function aryaPreviewResults(p, ctx) {
  try {
    const ev = getEvent(ctx.db, p.hexKey); if (!ev) return { success: false, error: 'Error: event not found' };
    const { sub, round } = storedRound(ctx, p), st = statusOf(ctx.db, round.parsed.eventID) || {}, info = { submissionId: sub ? sub.id : null, status: st.arya_status || '', error: st.arya_error || '', note: sub ? '' : 'Imported round (no submission): upload outcome goes to the audit log only.', sentAt: st.arya_sent_at || '',
      roundNo: round.parsed.roundNo, series: round.series.id, boats: round.ranked.length, races: round.parsed.races.length, aryaEventId: ev.arya_event_id || '' };
    try { return { success: true, ...info, payload: arya.buildResultsPayload(ctx.db, { ev, ...round }) }; }
    catch (e) { return { success: true, ...info, payloadError: e.message }; }
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
// Send (or re-send) a stored round's results to ARYA. { hexKey | submissionId, payload?, force }. A round already sent needs force.
async function aryaPushResults(p, ctx) {
  try {
    const { sub, round } = storedRound(ctx, p);
    if ((statusOf(ctx.db, round.parsed.eventID) || {}).arya_status === 'sent' && !p.force) return { success: false, error: 'Error: already sent to ARYA (use force to send again)' };
    return await arya.pushResults(ctx, sub ? sub.id : null, round, p.payload && typeof p.payload === 'object' ? { payload: p.payload } : {});
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}
// What would be sent, and how class / race type / ranking resolve. Sends nothing.
function aryaPreview(p, ctx) {
  const ev = getEvent(ctx.db, p.hexKey);
  if (!ev) return { success: false, error: 'Error: event not found' };
  const q = (sql, ...a) => { try { return ctx.db.prepare(sql).get(...a); } catch (_) { return undefined; } };
  const c = String(ev.class ?? '').trim(), sid = String(ev.series_id ?? '').trim();
  const k = q('SELECT k.class_id, k.class_name, a.class_code code, CAST(k.arya_class_id AS INTEGER) aryaId, a.class_name aryaName FROM classes k LEFT JOIN arya_classes a ON a.class_id = CAST(k.arya_class_id AS INTEGER) WHERE lower(trim(k.class_id)) = lower(?) OR lower(trim(k.class_name)) = lower(?)', c, c) || {};
  const s = q('SELECT s.id, s.series_name, s.arya_race_type raceType, s.arya_ranking ranking, r.race_type raceTypeName FROM series s LEFT JOIN arya_race_types r ON r.event_type_id = CAST(s.arya_race_type AS INTEGER) WHERE trim(s.id) = ?', sid) || {};
  const last = q('SELECT status, last_error error, synced_at at FROM arya_events WHERE event_key = ?', String(ev.hex_key).trim());
  const ev0 = q('SELECT msr_event_id id FROM arya_events WHERE event_key = ?', String(ev.hex_key).trim());
  const out = { success: true, eventId: ev0 && ev0.id != null ? ev0.id : null, last: last || null, resolved: { classCode: k.code || '', classId: k.aryaId ?? null, aryaClassName: k.aryaName || '', raceType: s.raceType || '', raceTypeName: s.raceTypeName || '', ranking: String(s.ranking ?? '').trim() } };
  try { out.payload = arya.buildPayload(ev, ctx.config, ctx.db, p.status === 'draft' ? 'draft' : 'published'); }
  catch (e) { out.payloadError = e.message; out.skeleton = arya.basePayload(ev, ctx.config, p.status === 'draft' ? 'draft' : 'published'); }
  if (out.payload) {   // what will actually be sent, including the fallbacks when the Class / Series fields are blank
    const cn = q('SELECT class_code code, class_name name FROM arya_classes WHERE class_id = ?', out.payload.class_id) || {};
    const tn = q('SELECT race_type name FROM arya_race_types WHERE event_type_id = ?', out.payload.event_type_id) || {};
    Object.assign(out.resolved, { sendClassCode: cn.code || '', sendClassId: out.payload.class_id, sendClassName: k.class_name || cn.name || '',
      sendEventTypeId: out.payload.event_type_id, sendEventType: tn.name || '' });
  }
  return out;
}
// Reference lists for the Class / Series editors (read-only; any signed-in user).
function aryaCodes(p, { db }) {
  try {
    const n = (sql, v) => { try { return db.prepare(sql).get(v).n; } catch (_) { return 0; } };   // how many Classes / Series use a code
    const classes = db.prepare('SELECT class_code code, class_id id, class_name name FROM arya_classes ORDER BY class_code').all()
      .map(c => ({ ...c, used: n('SELECT count(*) n FROM classes WHERE trim(arya_class_id) = ?', String(c.id)) }));
    const raceTypes = db.prepare('SELECT event_type_id id, race_type name FROM arya_race_types ORDER BY event_type_id').all()
      .map(t => ({ ...t, used: n('SELECT count(*) n FROM series WHERE trim(arya_race_type) = ?', String(t.id)) }));
    return { success: true, classes, raceTypes };
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
}

// Maintain the two ARYA lookup tables (add, change, remove). Admin only; every change is audited.
const fail = (m) => ({ success: false, error: 'Error: ' + m });
const intOf = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null);
const log = (ctx, action, sheet, id, before, after) => { try { require('../access').audit(ctx.db, ctx.user, action, 'racing', sheet, id, '', before, after); } catch (_) {} };

function aryaSaveClass(p, ctx) {   // { mode: 'add'|'edit', code, classId, name }
  try {
    const code = String(p.code ?? '').trim(), id = intOf(p.classId), name = String(p.name ?? '').trim();
    if (!code || /\s|,/.test(code)) return fail('class code is required and cannot contain spaces or commas');
    if (id === null) return fail('class_id must be a number');
    if (!name) return fail('class name is required');
    const old = ctx.db.prepare('SELECT * FROM arya_classes WHERE class_code = ?').get(code);
    if (p.mode === 'add' && old) return fail(`class code ${code} already exists`);
    const dup = ctx.db.prepare('SELECT class_code FROM arya_classes WHERE class_id = ? AND class_code <> ?').get(id, code);
    if (dup) return fail(`class_id ${id} is already used by ${dup.class_code}`);   // classes now link by class_id, so it must be unique
    if (p.mode !== 'add' && !old) return fail(`class code ${code} not found`);
    if (old) ctx.db.prepare('UPDATE arya_classes SET class_id = ?, class_name = ? WHERE class_code = ?').run(id, name, code);
    else ctx.db.prepare('INSERT INTO arya_classes (class_code, class_id, class_name) VALUES (?, ?, ?)').run(code, id, name);
    log(ctx, old ? 'update' : 'append', 'ARYA Classes', code, old || '', { class_code: code, class_id: id, class_name: name });
    return { success: true };
  } catch (e) { return fail(e.message); }
}
function aryaDeleteClass(p, ctx) {
  try {
    const code = String(p.code ?? '').trim(), old = ctx.db.prepare('SELECT * FROM arya_classes WHERE class_code = ?').get(code);
    if (!old) return fail(`class code ${code} not found`);
    const used = ctx.db.prepare('SELECT class_id FROM classes WHERE trim(arya_class_id) = ?').all(String(old.class_id));
    if (used.length) return fail(`${code} is still the ARYA class of ${used.length} class(es): ${used.map(u => u.class_id).join(', ')}. Change those first.`);
    ctx.db.prepare('DELETE FROM arya_classes WHERE class_code = ?').run(code);
    log(ctx, 'delete', 'ARYA Classes', code, old, '');
    return { success: true };
  } catch (e) { return fail(e.message); }
}
function aryaSaveRaceType(p, ctx) {   // { mode, eventTypeId, name }
  try {
    const id = intOf(p.eventTypeId), name = String(p.name ?? '').trim();
    if (id === null) return fail('event_type_id must be a number');
    if (!name) return fail('event type name is required');
    const old = ctx.db.prepare('SELECT * FROM arya_race_types WHERE event_type_id = ?').get(id);
    if (p.mode === 'add' && old) return fail(`event_type_id ${id} already exists`);
    if (p.mode !== 'add' && !old) return fail(`event_type_id ${id} not found`);
    if (old) ctx.db.prepare('UPDATE arya_race_types SET race_type = ? WHERE event_type_id = ?').run(name, id);
    else ctx.db.prepare('INSERT INTO arya_race_types (event_type_id, race_type) VALUES (?, ?)').run(id, name);
    log(ctx, old ? 'update' : 'append', 'ARYA Event Types', String(id), old || '', { event_type_id: id, race_type: name });
    return { success: true };
  } catch (e) { return fail(e.message); }
}
function aryaDeleteRaceType(p, ctx) {
  try {
    const id = intOf(p.eventTypeId), old = id === null ? null : ctx.db.prepare('SELECT * FROM arya_race_types WHERE event_type_id = ?').get(id);
    if (!old) return fail('event type not found');
    const used = ctx.db.prepare('SELECT id FROM series WHERE trim(arya_race_type) = ?').all(String(id));
    if (used.length) return fail(`"${old.race_type}" is still the ARYA event type of ${used.length} series: ${used.map(u => u.id).join(', ')}. Change those first.`);
    ctx.db.prepare('DELETE FROM arya_race_types WHERE event_type_id = ?').run(id);
    log(ctx, 'delete', 'ARYA Event Types', String(id), old, '');
    return { success: true };
  } catch (e) { return fail(e.message); }
}
for (const f of [aryaResultsStatus, aryaPreviewResults, aryaPushResults, aryaPushEvent, aryaSetStatus, aryaSyncEvents, aryaPreview, aryaSaveClass, aryaDeleteClass, aryaSaveRaceType, aryaDeleteRaceType]) f.admin = true;
/** Public results feed from mySailingResults, proxied so the browser is not blocked by CORS. */
async function aryaResults(p, ctx) {
  const id = String(p.eventId || "").replace(/\D/g, "");
  if (!id) return { ok: false, error: "eventId required" };
  const base = new URL(ctx.config.msrBaseUrl || "https://mysailingresults.com/api/v1").origin;
  const f = ctx.fetch || fetch;
  try {
    const r = await f(`${base}/api/results/get_results.php?eventid=${id}`);
    const text = await r.text();
    try { return JSON.parse(text); } catch (_) { return { ok: false, error: "Results service returned HTTP " + r.status }; }
  } catch (e) { return { ok: false, error: "Results service unreachable: " + e.message }; }
}
aryaResults.public = true;
module.exports = { aryaResults, aryaResultsStatus, aryaPreviewResults, aryaPushResults, aryaPushEvent, aryaSetStatus, aryaSyncEvents, aryaPreview, aryaCodes, aryaSaveClass, aryaDeleteClass, aryaSaveRaceType, aryaDeleteRaceType };
