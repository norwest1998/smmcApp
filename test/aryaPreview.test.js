const test = require('node:test'), assert = require('node:assert');
const Database = require('better-sqlite3');
const { aryaPreview } = require('../src/handlers/arya');
test('aryaPreview resolves class, race type and ranking and sends nothing', () => {
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE events(hex_key,date,class,regatta_type,event_type,event_name,rescheduled_date,series_id);
   CREATE TABLE classes(class_id,class_name,arya_class_id); CREATE TABLE series(id,series_name,arya_race_type,arya_ranking);
   CREATE TABLE arya_classes(class_code,class_id,class_name); CREATE TABLE arya_race_types(event_type_id,race_type); CREATE TABLE arya_events(event_key,status,last_error,synced_at);
   INSERT INTO events VALUES('E1','2027-03-06','SOL','Scratch','Competition','Sol race','', 'S1');
   INSERT INTO classes VALUES('SOL','Solent','11'); INSERT INTO series VALUES('S1','Sol series','5','Gold');
   INSERT INTO arya_classes VALUES('SOL',11,'Solent'); INSERT INTO arya_race_types VALUES(5,'Club Racing (HCP)');`);
  const r = aryaPreview({ hexKey: 'E1', status: 'draft' }, { db, config: { msrClubId: 54 } });
  assert.equal(r.resolved.classId, 11); assert.equal(r.resolved.raceTypeName, 'Club Racing (HCP)');
  assert.equal(r.payload.event_type_id, 5); assert.equal(r.payload.ranking, 'Gold'); assert.equal(r.payload.status, 'draft');
});

test('aryaPreview gives the ARYA fields the calendar modal shows; aryaCodes lists the lookups', () => {
  const { aryaCodes } = require('../src/handlers/arya');
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE events(hex_key,date,class,regatta_type,event_type,event_name,rescheduled_date,series_id);
   CREATE TABLE classes(class_id,class_name,arya_class_id); CREATE TABLE series(id,series_name,arya_race_type,arya_ranking);
   CREATE TABLE arya_classes(class_code,class_id,class_name); CREATE TABLE arya_race_types(event_type_id,race_type); CREATE TABLE arya_events(event_key,msr_event_id,status,last_error,synced_at);
   INSERT INTO events VALUES('E1','2027-03-06','SOL','Scratch','Competition','Sol race','', '');
   INSERT INTO classes VALUES('SOL','Solent','11'); INSERT INTO arya_classes VALUES('SOL',11,'Solent'); INSERT INTO arya_race_types VALUES(1,'Club Racing (SCR)');
   INSERT INTO arya_events VALUES('E1',99,'published',NULL,'now');`);
  const r = aryaPreview({ hexKey: 'E1' }, { db, config: {} });
  assert.equal(r.eventId, 99); assert.equal(r.resolved.sendClassCode, 'SOL'); assert.equal(r.resolved.sendClassId, 11);
  assert.equal(r.resolved.sendEventTypeId, 1); assert.equal(r.resolved.sendEventType, 'Club Racing (SCR)');
  const c = aryaCodes({}, { db }); assert.equal(c.classes[0].code, 'SOL'); assert.equal(c.raceTypes[0].id, 1);
});

test('ARYA lookup tables: add, change, refuse duplicates, refuse deleting what is in use', () => {
  const h = require('../src/handlers/arya');
  const db = new Database(':memory:');
  db.exec(`CREATE TABLE classes(class_id,class_name,arya_class_id); CREATE TABLE series(id,arya_race_type);
   CREATE TABLE arya_classes(class_code PRIMARY KEY,class_id,class_name); CREATE TABLE arya_race_types(event_type_id PRIMARY KEY,race_type);
   INSERT INTO classes VALUES('SOL','Solent','12'); INSERT INTO series VALUES('S1','5');`);
  const ctx = { db, user: { email: 'a@b.c' } };
  assert.ok(h.aryaSaveClass({ mode: 'add', code: 'SOL', classId: '11', name: 'Soling' }, ctx).success);
  assert.ok(!h.aryaSaveClass({ mode: 'add', code: 'SOL', classId: '11', name: 'x' }, ctx).success);       // duplicate
  assert.ok(!h.aryaSaveClass({ mode: 'add', code: 'X Y', classId: '1', name: 'x' }, ctx).success);          // spaces
  assert.ok(h.aryaSaveClass({ mode: 'edit', code: 'SOL', classId: '12', name: 'Soling 2' }, ctx).success);
  assert.equal(db.prepare('SELECT class_id FROM arya_classes').get().class_id, 12);
  assert.ok(!h.aryaDeleteClass({ code: 'SOL' }, ctx).success);                                                // still used by a class
  assert.ok(h.aryaSaveRaceType({ mode: 'add', eventTypeId: '5', name: 'Club Racing (HCP)' }, ctx).success);
  assert.ok(h.aryaSaveRaceType({ mode: 'add', eventTypeId: '6', name: 'Other' }, ctx).success);
  assert.ok(!h.aryaDeleteRaceType({ eventTypeId: '5' }, ctx).success);                                        // used by series S1
  assert.ok(h.aryaDeleteRaceType({ eventTypeId: '6' }, ctx).success);
  const c = h.aryaCodes({}, ctx); assert.equal(c.classes[0].used, 1); assert.equal(c.raceTypes[0].used, 1);
});
