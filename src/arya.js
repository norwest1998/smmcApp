// mySailingResults (ARYA) Event API client. Config: MSR_API_KEY, MSR_BASE_URL, MSR_CLUB_ID.
const CLASS_IDS = { '10R': 2, A: 3, DF65: 8, DF95: 10, IOM: 1, RCL: 9, RM: 4, SOL: 11 };
const CLASS_NAMES = { '10R': 'International Ten Rater', A: 'A Class', DF65: 'DF65', DF95: 'DF95', IOM: 'International One Metre', RCL: 'RC Laser', RM: 'Marblehead', SOL: 'Soling' };
const TYPE_IDS = { 'club racing (scr)': 1, 'club racing (hcp)': 5, 'club sailing (no series score)': 10,
  'club championship (hcp)': 11, 'club championship (scr)': 12 };

// ev = row from the events table (hex_key, date, class, regatta_type, event_type, event_name, rescheduled_date).
const norm = (v) => String(v ?? '').trim().toLowerCase();
function lookup(db, sql, ...args) { try { return db && db.prepare(sql).get(...args); } catch (_) { return undefined; } }   // tables may be absent in tests

// Class: events.class -> classes.arya_class_id (the ARYA class_id itself); falls back to matching the code or name directly.
function classId(ev, db) {
  const c = String(ev.class ?? '').trim();
  const mapped = lookup(db, `SELECT CAST(k.arya_class_id AS INTEGER) id FROM classes k
    WHERE (lower(trim(k.class_id)) = lower(?) OR lower(trim(k.class_name)) = lower(?)) AND trim(coalesce(k.arya_class_id, '')) <> ''`, c, c);
  if (mapped && mapped.id) return mapped.id;
  return CLASS_IDS[c.toUpperCase()] || CLASS_IDS[Object.keys(CLASS_NAMES).find((k) => norm(CLASS_NAMES[k]) === norm(c))];
}

// Race type: events.series_id -> series.arya_race_type; falls back to the event_type / regatta_type rules below.
function typeId(ev, db) {
  const t = norm(ev.event_type);
  if (t === 'social') return undefined;                       // social sailing is not sent to ARYA
  const m = lookup(db, `SELECT r.event_type_id FROM series s JOIN arya_race_types r ON r.event_type_id = CAST(s.arya_race_type AS INTEGER)
    WHERE trim(s.id) = ?`, String(ev.series_id ?? '').trim());
  if (m) return m.event_type_id;
  if (TYPE_IDS[t]) return TYPE_IDS[t];                        // full name, e.g. "Club Racing (SCR)"
  const r = norm(ev.regatta_type), hcp = /handicap|hcp/.test(r), champ = /champ/.test(r);
  if (t === 'competition') return champ ? (hcp ? 11 : 12) : (hcp ? 5 : 1);   // Scratch is the default
  return TYPE_IDS[norm(`${ev.event_type} (${ev.regatta_type})`)];
}
function buildPayload(ev, cfg, db, status = 'published') {
  const cls = classId(ev, db), type = typeId(ev, db);
  if (!cls) throw new Error('Unknown class: ' + ev.class);
  if (!type) throw new Error(`Unknown event type: ${ev.event_type} / ${ev.regatta_type}`);
  const start = String(ev.rescheduled_date || ev.date).slice(0, 10);   // ISO in smmcApp
  const rk = lookup(db, 'SELECT arya_ranking r FROM series WHERE trim(id) = ?', String(ev.series_id ?? '').trim());
  const ranking = rk && String(rk.r ?? '').trim();   // blank = omit the field (ARYA's non-ranking default)
  const hhmm = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(v ?? '').trim()); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : undefined; };
  // Contact = the series coordinator, looked up in members by name. Blank values are left out.
  const co = lookup(db, `SELECT trim(m.member_name) n, trim(m.email) e, trim(m.phone) p FROM series s JOIN members m
    ON lower(trim(m.member_name)) = lower(trim(s.coordinator)) WHERE trim(s.id) = ? AND trim(s.coordinator) <> ''`, String(ev.series_id ?? '').trim());
  return {
    external_event_id: externalId(ev),
    name: ev.event_name || `${ev.class} ${ev.regatta_type}`.trim(),
    status,
    club_id: Number((cfg.msrClubId ?? cfg.MSR_CLUB_ID) || 54),
    class_id: cls,
    event_type_id: type,
    start_date: start,
    end_date: start,
    start_time: hhmm(ev.start),   // HH:MM, from the event's Start / Finish
    end_time: hhmm(ev.finish),
    location: (cfg.msrLocation ?? cfg.MSR_LOCATION) || undefined,
    region_code: 'NSW',
    country_code: 'AUS',
    ...(ranking ? { ranking } : {}),
    contact_name: (co && co.n) || undefined,
    contact_phone: (co && co.p) || undefined,
    contact_email: (co && co.e) || undefined,
  };
}
const externalId = (ev) => `smmc-${String(ev.hex_key).trim()}`;   // stable across edits

async function msr(ctx, method, path, body) {
  const MSR_API_KEY = ctx.config.msrApiKey || process.env.MSR_API_KEY, MSR_BASE_URL = ctx.config.msrBaseUrl || process.env.MSR_BASE_URL || 'https://mysailingresults.com/api/v1';
  if (!MSR_API_KEY) throw new Error('MSR_API_KEY not set');
  let last;
  const url = String(MSR_BASE_URL).replace(/\/+$/, '') + path;
  for (let i = 0; i < 3; i++) {                       // retry 5xx/timeouts with same payload
    try {
      const r = await ctx.fetch(url, {
        method,
        headers: { Authorization: 'Bearer ' + MSR_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      });
      let j;   // keep what a non-JSON reply (e.g. an HTML 404 page) says instead of hiding it
      if (typeof r.text === 'function') { const t = await r.text(); try { j = t ? JSON.parse(t) : {}; } catch (_) { j = { raw: t.replace(/\s+/g, ' ').slice(0, 200) }; } }
      else j = await r.json().catch(() => ({}));
      if (r.status < 500) return { status: r.status, body: j, url };
      last = new Error('HTTP ' + r.status);
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
  }
  throw last;
}

function save(db, key, ext, patch) {
  db.prepare(`INSERT INTO arya_events (event_key, external_event_id, msr_event_id, status, last_error, synced_at)
    VALUES (@key,@ext,@id,@status,@err,datetime('now'))
    ON CONFLICT(event_key) DO UPDATE SET msr_event_id=COALESCE(@id,msr_event_id),
      status=COALESCE(@status,status), last_error=@err, synced_at=datetime('now')`)
    .run({ key: String(key), ext, id: patch.id ?? null, status: patch.status ?? null, err: patch.err ?? null });
}

// One audit_log row per call to ARYA (success or failure). Background pushes have no signed-in user, so they log as the system.
function auditLog(ctx, ev, detail, before, after, ok) {
  try {
    require('./access').audit(ctx.db, ctx.user || { email: 'system (ARYA)' }, 'arya', 'calendar', 'Event Data',
      String(ev.hex_key).trim(), detail, before, after, ok ? 'Success' : 'Failed');
  } catch (e) { console.warn('ARYA audit failed:', e.message); }   // never let logging break the upload
}

// The fields a person may change before sending. A blank value leaves the field out; the ids must be numbers.
const OVERRIDE_KEYS = ['name', 'status', 'club_id', 'class_id', 'event_type_id', 'start_date', 'end_date', 'start_time', 'end_time',
  'location', 'region_code', 'country_code', 'ranking', 'contact_name', 'contact_phone', 'contact_email'];
function basePayload(ev, cfg, status = 'published') {   // the always-valid minimum, used when class or type cannot be worked out
  const start = String(ev.rescheduled_date || ev.date || '').slice(0, 10);
  return { external_event_id: externalId(ev), name: ev.event_name || `${ev.class ?? ''} ${ev.regatta_type ?? ''}`.trim() || externalId(ev), status,
    club_id: Number((cfg.msrClubId ?? cfg.MSR_CLUB_ID) || 54), start_date: start, end_date: start, region_code: 'NSW', country_code: 'AUS' };
}
function applyOverride(payload, o) {
  const out = { ...payload };
  for (const k of OVERRIDE_KEYS) {
    if (!(k in o)) continue;
    const v = typeof o[k] === 'string' ? o[k].trim() : o[k];
    if (v === '' || v === null || v === undefined) { delete out[k]; continue; }
    if (['club_id', 'class_id', 'event_type_id'].includes(k)) { if (!/^\d+$/.test(String(v))) throw new Error(`${k} must be a number`); out[k] = Number(v); }
    else out[k] = String(v);
  }
  if (!['draft', 'published'].includes(out.status)) throw new Error('status must be draft or published');
  for (const k of ['class_id', 'event_type_id', 'start_date']) if (!out[k]) throw new Error(`${k} is required`);
  return out;
}

// Create (or confirm) the event on mySailingResults. Safe to repeat: 200 = already there.
async function pushEvent(ctx, ev, opts = {}) {   // opts.status: 'draft' for tests
  const key = String(ev.hex_key).trim();
  let payload;
  try {
    try { payload = buildPayload(ev, ctx.config, ctx.db, opts.status); }
    catch (e) { if (!opts.override) throw e; payload = basePayload(ev, ctx.config, opts.status); }   // a person is supplying the missing values
    if (opts.override) payload = applyOverride(payload, opts.override);
  } catch (e) { return { success: false, error: 'Error: ' + e.message }; }
  let status, body, url;
  try { ({ status, body, url } = await msr(ctx, 'POST', '/events', payload)); }
  catch (e) {
    save(ctx.db, key, payload.external_event_id, { err: e.message });
    auditLog(ctx, ev, 'ARYA create', payload.external_event_id, e.message, false);
    return { success: false, error: 'Error: ' + e.message };
  }
  if (status === 200 || status === 201) {
    save(ctx.db, key, payload.external_event_id, { id: body.event_id, status: body.status });
    auditLog(ctx, ev, 'ARYA create', payload.external_event_id, `ARYA event ${body.event_id} (${body.status}); HTTP ${status}`, true);
    try { ctx.db.prepare('UPDATE events SET arya_event_id = ? WHERE trim(hex_key) = ?').run(String(body.event_id), key); }   // record the ARYA id on the event
    catch (_) { /* events.arya_event_id not migrated yet; arya_events still has it */ }
    return { success: true, event_id: body.event_id, status: body.status, http: status, response: body };
  }
  const err = `HTTP ${status} from POST ${url}: ${JSON.stringify(body).slice(0, 300)}`;
  save(ctx.db, key, payload.external_event_id, { err });
  auditLog(ctx, ev, 'ARYA create', payload.external_event_id, err, false);
  return { success: false, error: 'Error: ' + err, http: status, response: body };
}

// status: 'published' | 'cancelled' | 'cancelled_hidden'
async function setStatus(ctx, ev, status) {
  const key = String(ev.hex_key).trim();
  const row = ctx.db.prepare('SELECT * FROM arya_events WHERE event_key=?').get(key);
  if (!row || !row.msr_event_id) return { success: false, error: 'Error: event not on mySailingResults yet' };
  let r;
  try { r = await msr(ctx, 'PATCH', '/events/' + row.msr_event_id, { status }); }
  catch (e) { save(ctx.db, key, row.external_event_id, { err: e.message }); auditLog(ctx, ev, 'ARYA status', row.status, e.message, false); return { success: false, error: 'Error: ' + e.message }; }
  if (r.status === 200) {
    save(ctx.db, key, row.external_event_id, { status: r.body.status });
    auditLog(ctx, ev, 'ARYA status', row.status, r.body.status, true);
    return { success: true, status: r.body.status, http: r.status, response: r.body };
  }
  const err = `HTTP ${r.status} from PATCH ${r.url}: ${JSON.stringify(r.body).slice(0, 300)}`;
  save(ctx.db, key, row.external_event_id, { err });
  auditLog(ctx, ev, 'ARYA status', row.status, err, false);
  return { success: false, error: 'Error: ' + err, http: r.status, response: r.body };
}

const isSocial = ev => norm(ev.class) === 'social' || norm(ev.event_type) === 'social';

// Push events that are not on mySailingResults yet. opts: { season, fromDate }. Social events are skipped.
async function syncEvents(ctx, opts = {}) {
  const where = ['a.msr_event_id IS NULL'], args = [];
  if (opts.season) { where.push('trim(e.season) = ?'); args.push(opts.season); }
  if (opts.fromDate) { where.push("coalesce(nullif(e.rescheduled_date,''), e.date) >= ?"); args.push(opts.fromDate); }
  const rows = ctx.db.prepare(`SELECT e.* FROM events e LEFT JOIN arya_events a ON a.event_key = trim(e.hex_key)
    WHERE ${where.join(' AND ')} AND trim(e.hex_key) <> ''`).all(...args);
  const out = { pushed: 0, skipped: 0, failed: [] };
  for (const ev of rows) {
    if (isSocial(ev)) { out.skipped++; continue; }
    try { const r = await pushEvent(ctx, ev); r.success ? out.pushed++ : out.failed.push({ event: ev.hex_key, error: r.error }); }
    catch (e) { out.failed.push({ event: ev.hex_key, error: e.message }); }
  }
  return { success: true, ...out };
}

// Fire-and-forget push of one event (used by Add Event). Never throws; errors land in arya_events.last_error.
function queuePush(db, hexKey) {
  const config = require('./config');
  if (!config.msrApiKey) return;
  setImmediate(async () => {
    try {
      const ev = db.prepare('SELECT * FROM events WHERE trim(hex_key) = ?').get(String(hexKey).trim());
      if (!ev || isSocial(ev)) return;
      await pushEvent({ db, config, fetch }, ev);
    } catch (e) { console.warn('ARYA push failed for', hexKey, e.message); }
  });
}


// ===== Results upload (POST /api/scoring/results-upload.php) =====
// Runs only after a round is fully stored (scores, handicaps, totals, submission marked processed, calendar marked).
// A failure here never undoes the round. It is sent once with no automatic retry: each successful upload creates a
// new import record on mySailingResults, so a timeout is recorded as 'unknown' and checked by a person before resending.
const RACE_CODES = new Set(['DNC', 'DNS', 'DNF', 'TLE', 'RET', 'NSC', 'DSQ', 'OCS', 'BFD', 'UFD', 'DNE', 'ZFP', 'SCP', 'DPI', 'RDGA', 'RDGF', 'RDGN', 'WDN']);
const CODE_CASE = { RDGA: 'RDGa', RDGF: 'RDGf', RDGN: 'RDGn' };

function resultsUrl(ctx) {
  if (process.env.MSR_RESULTS_URL) return process.env.MSR_RESULTS_URL;
  const base = ctx.config.msrBaseUrl || process.env.MSR_BASE_URL || 'https://mysailingresults.com/api/v1';
  return new URL(base).origin + '/api/scoring/results-upload.php';
}

/** The upload body from a scored round. ranked = engine ranking; every competitor gets points for every race. */
function buildResultsPayload(db, { ev, parsed, ranked, series }) {
  const E = require('./scoring/engine');
  const races = parsed.races || [], n = races.length;
  if (!n) throw new Error('no races to upload');
  if (ranked.length < 2) throw new Error('mySailingResults needs at least two competitors');
  const dnc = E.dncValue(series, Number(parsed.competitorCount) || ranked.length, n);
  const inRace = (race, id) => [race.positions, race.dns, race.dnf, race.raceRO].some(l => (l || []).indexOf(id) > -1);
  const competitors = ranked.map(sc => {
    const out = { position: sc.rank, name: sc.member, sail_number: String(sc.sail ?? ''), races: {}, discarded_races: [] }, codes = {};
    let k = -1;
    races.forEach((race, i) => {
      const r = 'r' + (i + 1);
      if (!inRace(race, sc.boatId)) { out.races[r] = dnc; codes[r] = 'DNC'; return; }
      k++;
      out.races[r] = sc.racescore[k];
      const p = sc.placements[k], code = typeof p === 'string' ? p.toUpperCase() : '';
      if (RACE_CODES.has(code)) codes[r] = CODE_CASE[code] || code;
      if (sc.discards && sc.discards[k]) out.discarded_races.push(i + 1);
    });
    if (Object.keys(codes).length) out.race_codes = codes;
    return out;
  });
  const payload = { event_id: Number(ev.arya_event_id), result_date: (() => { try { const d = E.isoDate(E.parseDate(parsed.date)); if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d; } catch (_) {} return String(parsed.date).slice(0, 10); })(), race_count: n, competitors };
  let type; try { type = typeId(ev, db); } catch (_) {}
  if (type === 5) payload.scoring_system = 'single_fleet_handicap';   // Club Racing (HCP)
  return payload;
}

function saveStatus(db, id, patch, eventId) {
  const at = ['sent', 'unknown', 'failed'].includes(patch.status) ? new Date().toISOString() : null;
  if (id) db.prepare('UPDATE results_submissions SET arya_status = ?, arya_error = ?, arya_http = ?, arya_sent_at = ? WHERE id = ?').run(patch.status, patch.error ?? null, patch.http ?? null, at, id);
  if (eventId) db.prepare(`INSERT INTO arya_results (event_id, arya_status, arya_error, arya_http, arya_sent_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(event_id) DO UPDATE SET arya_status = excluded.arya_status, arya_error = excluded.arya_error, arya_http = excluded.arya_http, arya_sent_at = excluded.arya_sent_at`)
    .run(String(eventId).trim().toLowerCase(), patch.status, patch.error ?? null, patch.http ?? null, at);
}

/** Send one round's results. Returns { success, status, ... }; never throws. */
async function pushResults(ctx, submissionId, round, opts = {}) {   // opts.payload: an edited body sent as it is (event_id is always the event's own ARYA id)
  const db = ctx.db, ev = db.prepare('SELECT * FROM events WHERE trim(hex_key) = ?').get(String(round.parsed.eventID).trim());
  const setSubmission = (d, id, patch) => saveStatus(d, id, patch, round.parsed.eventID);   // submission row (if any) and the per-event status
  const audit = (ok, after) => { try { require('./access').audit(db, ctx.user || { email: 'system (ARYA)' }, 'arya', 'results', 'RaceResultsArchive', String(round.parsed.eventID), 'ARYA results upload', '', after, ok ? 'Success' : 'Failed'); } catch (_) {} };
  const stop = (status, error) => { setSubmission(db, submissionId, { status, error }); return { success: status === 'skipped', status, error }; };
  if (!(ctx.config.msrApiKey || process.env.MSR_API_KEY)) return stop('skipped', 'MSR_API_KEY not set');
  if (!ev) return stop('skipped', 'no calendar event for ' + round.parsed.eventID);
  if (isSocial(ev) || String(round.series.id).toUpperCase() === 'SOCIAL') return stop('skipped', 'social sailing is not sent to ARYA');
  if (!String(ev.arya_event_id ?? '').trim()) return stop('skipped', 'event has no ARYA Event ID (send the event to ARYA first)');
  let payload;
  try {
    payload = buildResultsPayload(db, { ev, ...round });
    if (opts.payload) {
      if (!opts.payload || !Array.isArray(opts.payload.competitors) || opts.payload.competitors.length < 2) throw new Error('edited payload needs at least two competitors');
      payload = { ...opts.payload, event_id: payload.event_id };
    }
  } catch (e) { audit(false, e.message); return stop('failed', e.message); }
  const key = ctx.config.msrApiKey || process.env.MSR_API_KEY;
  try {
    const r = await ctx.fetch(resultsUrl(ctx), { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(payload) });
    const text = typeof r.text === 'function' ? await r.text() : '';
    let body; try { body = text ? JSON.parse(text) : {}; } catch (_) { body = { raw: text.replace(/\s+/g, ' ').slice(0, 200) }; }
    if (r.status === 200) {
      setSubmission(db, submissionId, { status: 'sent', http: 200 });
      audit(true, `ARYA event ${payload.event_id}: ${payload.competitors.length} competitors, ${payload.race_count} races; ${body.results_url || ''}`);
      return { success: true, status: 'sent', http: 200, response: body };
    }
    const err = `HTTP ${r.status}: ${JSON.stringify(body).slice(0, 300)}`;
    const status = r.status >= 500 ? 'unknown' : 'failed';   // a 5xx may still have imported: check the event's import history before resending
    setSubmission(db, submissionId, { status, error: err, http: r.status });
    audit(false, err);
    return { success: false, status, http: r.status, error: err };
  } catch (e) {
    setSubmission(db, submissionId, { status: 'unknown', error: e.message });   // timeout or dropped connection: the upload may have arrived
    audit(false, e.message);
    return { success: false, status: 'unknown', error: e.message };
  }
}

/** Called once a round is fully stored. Runs after the current request has finished, so nothing waits on ARYA. Never throws. */
function queueResults(db, user, submissionId, round) {
  if (process.env.NODE_TEST_CONTEXT) return;   // never call ARYA from the test runner, even when .env holds a real key
  setImmediate(async () => {
    if (!db.open) return;
    try { await pushResults({ db, user, config: require('./config'), fetch }, submissionId, round); }
    catch (e) { console.warn('ARYA results upload failed for submission', submissionId, e.message); }
  });
}

module.exports = { buildResultsPayload, pushResults, queueResults, buildPayload, basePayload, OVERRIDE_KEYS, pushEvent, setStatus, syncEvents, queuePush, externalId };
