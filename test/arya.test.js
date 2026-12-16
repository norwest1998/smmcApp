const test = require('node:test'), assert = require('node:assert');
const Database = require('better-sqlite3'), fs = require('fs'), path = require('path');
const arya = require('../src/arya');

function ctx(responses) {
  const db = new Database(':memory:');
  db.exec(fs.readFileSync(path.join(__dirname, '../migrations/012_arya.sql'), 'utf8'));
  db.exec("CREATE TABLE audit_log (_id INTEGER PRIMARY KEY, hex_code, timestamp, user_name, email, session_id, action, domain, sheet, detail, old_value, new_value, success)");
  const calls = [];
  return { db, calls, config: { msrApiKey: 'k', msrClubId: 54 },
    fetch: async (url, o) => { calls.push({ url, o }); const r = responses.shift();
      return { status: r.status, json: async () => r.body }; } };
}
const ev = { hex_key: 'ab12', event_name: 'Soling Club Racing', class: 'SOL', event_type: 'Club Racing', regatta_type: 'SCR',
  date: '2027-02-13' };

test('payload maps class and type', () => {
  const p = arya.buildPayload(ev, { MSR_CLUB_ID: 54 });
  assert.equal(p.class_id, 11); assert.equal(p.event_type_id, 1); assert.equal(p.end_date, '2027-02-13');
});
test('push stores event id; repeat 200 is fine; cancel patches', async () => {
  const c = ctx([{ status: 201, body: { event_id: 23001, status: 'published' } },
                 { status: 200, body: { event_id: 23001, status: 'published' } },
                 { status: 200, body: { event_id: 23001, status: 'cancelled_hidden' } }]);
  assert.equal((await arya.pushEvent(c, ev)).event_id, 23001);
  assert.equal((await arya.pushEvent(c, ev)).success, true);
  assert.equal((await arya.setStatus(c, ev, 'cancelled_hidden')).status, 'cancelled_hidden');
  assert.ok(c.calls[2].url.endsWith('/events/23001'));
  const log = c.db.prepare('SELECT * FROM audit_log ORDER BY _id').all();
  assert.equal(log.length, 3); assert.equal(log[0].action, 'arya'); assert.equal(log[0].hex_code, 'ab12'); assert.equal(log[2].detail, 'ARYA status'); assert.equal(log[2].success, 'Success');
});
test('422 is recorded as error', async () => {
  const c = ctx([{ status: 422, body: { error: 'bad' } }]);
  assert.equal((await arya.pushEvent(c, ev)).success, false);
  assert.ok(c.db.prepare('SELECT last_error FROM arya_events').get().last_error.includes('422'));
  const a = c.db.prepare('SELECT * FROM audit_log').get(); assert.equal(a.success, 'Failed'); assert.equal(a.email, '');
});

test('class and race type come from the ARYA code tables', () => {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE classes (class_id TEXT PRIMARY KEY, class_name TEXT); CREATE TABLE series (id TEXT PRIMARY KEY, series_name TEXT);");
  db.exec("INSERT INTO classes VALUES ('Soling','Soling'), ('DF95','DF95 Dragon Force'); INSERT INTO series VALUES ('S1','Soling Handicap'), ('S2','Soling Championship Scratch'), ('S3','Odd Series');");
  db.exec(fs.readFileSync(path.join(__dirname, '../migrations/014_arya_codes.sql'), 'utf8').replace(/INSERT INTO sheet_map[\s\S]*$/, ''));
  db.exec(fs.readFileSync(path.join(__dirname, '../migrations/016_arya_class_id.sql'), 'utf8').replace(/UPDATE sheet_map[\s\S]*$/, ''));
  assert.equal(db.prepare("SELECT arya_class_id c FROM classes WHERE class_id='Soling'").get().c, '11');    // matched by name
  assert.equal(db.prepare("SELECT arya_class_id c FROM classes WHERE class_id='DF95'").get().c, '10');      // matched by id
  assert.equal(db.prepare("SELECT arya_race_type t FROM series WHERE id='S1'").get().t, '5');
  assert.equal(db.prepare("SELECT arya_race_type t FROM series WHERE id='S2'").get().t, '12');
  assert.equal(db.prepare("SELECT arya_race_type t FROM series WHERE id='S3'").get().t, null);
  db.prepare("UPDATE series SET arya_race_type='11' WHERE id='S3'").run();                                    // manual override wins
  const ev = { hex_key: 'x', date: '2027-02-13', class: 'Soling', event_type: 'Competition', regatta_type: 'Scratch', series_id: 'S3', event_name: 'n' };
  const p = arya.buildPayload(ev, { msrClubId: 54 }, db);
  assert.equal(p.class_id, 11); assert.equal(p.event_type_id, 11);
});

test('ranking is omitted while series.arya_ranking is blank', () => {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE series (id TEXT PRIMARY KEY, series_name TEXT); INSERT INTO series VALUES ('S1','Soling Scratch');");
  db.exec(fs.readFileSync(path.join(__dirname, '../migrations/015_arya_ranking.sql'), 'utf8').replace(/INSERT INTO sheet_map[\s\S]*$/, ''));
  const ev = { hex_key: 'x', date: '2027-02-13', class: 'SOL', event_type: 'Competition', regatta_type: 'Scratch', series_id: 'S1', event_name: 'n' };
  assert.equal('ranking' in arya.buildPayload(ev, { msrClubId: 54 }, db), false);
  db.prepare("UPDATE series SET arya_ranking='  '").run();
  assert.equal('ranking' in arya.buildPayload(ev, { msrClubId: 54 }, db), false);   // whitespace counts as blank
  db.prepare("UPDATE series SET arya_ranking='1'").run();
  assert.equal(arya.buildPayload(ev, { msrClubId: 54 }, db).ranking, '1');
});

test('tester path: draft status is sent when asked', async () => {
  const c = ctx([{ status: 201, body: { event_id: 7, status: 'draft' } }]);
  const r = await arya.pushEvent(c, { hex_key: 'TEST-1', date: '2027-03-01', class: 'SOL', event_type: 'Competition', regatta_type: 'Scratch', event_name: 'x' }, { status: 'draft' });
  assert.equal(JSON.parse(c.calls[0].o.body).status, 'draft'); assert.equal(r.status, 'draft');
});

test('start/end time and series coordinator contact are sent; blanks are left out', () => {
  const Database = require('better-sqlite3'), db = new Database(':memory:');
  db.exec(`CREATE TABLE series(id,series_name,arya_race_type,arya_ranking,coordinator); CREATE TABLE members(member_name,email,phone);
   INSERT INTO series VALUES('S1','x','','','Jo Bloggs'),('S2','y','','','Nobody');
   INSERT INTO members VALUES('jo bloggs','jo@example.com','0400 000 000');`);
  const ev = { hex_key: 'E1', date: '2027-03-06', class: 'SOL', regatta_type: 'Scratch', event_type: 'Competition', event_name: 'x', start: '11:00:00', finish: '13:00', series_id: 'S1' };
  const p = arya.buildPayload(ev, {}, db);
  assert.equal(p.start_time, '11:00'); assert.equal(p.end_time, '13:00');
  assert.equal(p.contact_name, 'jo bloggs'); assert.equal(p.contact_email, 'jo@example.com'); assert.equal(p.contact_phone, '0400 000 000');
  const q = JSON.parse(JSON.stringify(arya.buildPayload({ ...ev, series_id: 'S2', start: '', finish: null }, {}, db)));
  for (const k of ['start_time', 'end_time', 'contact_name', 'contact_email', 'contact_phone']) assert.ok(!(k in q), k);
});

test('the ARYA event id is recorded on the event', async () => {
  const c = ctx([{ status: 201, body: { event_id: 4242, status: 'draft' } }]);
  c.db.exec(`CREATE TABLE events (hex_key TEXT, arya_event_id TEXT); INSERT INTO events VALUES ('ab12', NULL);`);
  await arya.pushEvent(c, ev, { status: 'draft' });
  assert.equal(c.db.prepare("SELECT arya_event_id a FROM events").get().a, '4242');
});
test('migration 017 back-fills arya_event_id from arya_events', () => {
  const c = ctx([]);
  c.db.exec("CREATE TABLE events (hex_key TEXT); INSERT INTO events VALUES (' ab12 ');");
  c.db.prepare("INSERT INTO arya_events (event_key, external_event_id, msr_event_id, status) VALUES ('ab12','smmc-ab12',77,'published')").run();
  c.db.exec(fs.readFileSync(path.join(__dirname, '../migrations/017_arya_event_id.sql'), 'utf8').replace(/INSERT INTO sheet_map[\s\S]*$/, ''));
  assert.equal(c.db.prepare("SELECT arya_event_id a FROM events").get().a, '77');
});

test('a non-JSON 404 shows the URL and what came back', async () => {
  const c = ctx([]);
  c.config.msrBaseUrl = 'https://example.test/wrong/';
  c.fetch = async (url) => ({ status: 404, text: async () => '<html><body>Not   Found</body></html>' });
  const r = await arya.pushEvent(c, ev);
  assert.equal(r.success, false);
  assert.ok(r.error.includes('POST https://example.test/wrong/events'), r.error);   // no double slash
  assert.ok(r.error.includes('Not Found'), r.error);
});

test('edited ARYA fields are sent instead of the calculated ones; blank leaves a field out', async () => {
  const c = ctx([{ status: 201, body: { event_id: 9, status: 'draft' } }]);
  const r = await arya.pushEvent(c, ev, { status: 'draft', override: { name: 'Changed name', class_id: '10', start_time: '10:30', location: '', contact_name: 'Jo', ranking: '' } });
  assert.ok(r.success);
  const sent = JSON.parse(c.calls[0].o.body);
  assert.equal(sent.name, 'Changed name'); assert.equal(sent.class_id, 10); assert.equal(sent.start_time, '10:30'); assert.equal(sent.contact_name, 'Jo');
  assert.ok(!('location' in sent) && !('ranking' in sent)); assert.equal(sent.external_event_id, 'smmc-ab12');
});
test('edited fields can supply a class the app cannot work out; bad values are refused without calling ARYA', async () => {
  const c = ctx([{ status: 201, body: { event_id: 10, status: 'draft' } }]);
  const odd = { ...ev, class: 'Mystery' };
  assert.equal((await arya.pushEvent(c, odd, { status: 'draft' })).success, false);                       // unknown class, no override
  assert.equal((await arya.pushEvent(c, odd, { status: 'draft', override: { class_id: '11', event_type_id: '1' } })).success, true);
  const bad = await arya.pushEvent(ctx([]), ev, { override: { class_id: 'abc' } });
  assert.equal(bad.success, false); assert.ok(bad.error.includes('class_id must be a number'));
  assert.equal((await arya.pushEvent(ctx([]), ev, { override: { status: 'cancelled' } })).success, false);
});

test("aryaResults: public feed is proxied by event id, bad ids and bad replies are handled", async () => {
  const { aryaResults } = require("../src/handlers/arya");
  const seen = [], config = { msrBaseUrl: "https://mysailingresults.com/api/v1" };
  const fetch = async url => { seen.push(url); return { status: 200, text: async () => JSON.stringify({ ok: true, results: [1] }) }; };
  assert.deepEqual(await aryaResults({ eventId: "12ab3" }, { config, fetch }), { ok: true, results: [1] });
  assert.equal(seen[0], "https://mysailingresults.com/api/results/get_results.php?eventid=123");
  assert.equal((await aryaResults({ eventId: "x" }, { config, fetch })).ok, false);
  assert.match((await aryaResults({ eventId: "5" }, { config, fetch: async () => ({ status: 502, text: async () => "<html>" }) })).error, /HTTP 502/);
  assert.match((await aryaResults({ eventId: "5" }, { config, fetch: async () => { throw new Error("ENOTFOUND"); } })).error, /unreachable/);
  assert.equal(aryaResults.public, true);
});
