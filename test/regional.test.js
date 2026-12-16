const test = require("node:test");
const assert = require("node:assert");
const { parseEvents, findConflicts, assignConflicts, extractEventId } = require("../src/regional");

const html = `<ul><li>10-11 October 2026 <a href="/events/21116">2026 NSW IOM State Championship</a></li>
<li>12 Oct 2026 <a href="/events/21117">DF95 Cup</a></li><li><a href="/news/x">News item 5 Oct 2026</a></li></ul>`;

test("parseEvents reads date, class, state, url", () => {
  const ev = parseEvents(html, 2026);
  assert.equal(ev.length, 2);
  assert.deepEqual([ev[0].date, ev[0].class, ev[0].state, ev[0].url], ["2026-10-10", "IOM", "NSW", "https://radiosailing.org.au/events/21116"]);
});

test("findConflicts uses ±3 days and class match; General matches all", () => {
  const reg = [{ name: "A", url: "u1", class: "IOM", date: "2026-10-14" }, { name: "B", url: "u2", class: "DF95", date: "2026-10-15" }];
  assert.deepEqual(findConflicts("2026-10-11", "IOM", reg).map(c => c.name), ["A"]);
  assert.deepEqual(findConflicts("2026-10-12", "General", reg).map(c => c.name), ["A", "B"]);
  assert.equal(findConflicts("2026-10-10", "IOM", reg).length, 0);
});

test("assignConflicts puts the conflicts on the first row of a date and clears the rest", () => {
  const reg = [{ name: "A", url: "https://x/events/5", class: "IOM", date: "2026-10-11" }];
  const r = assignConflicts([{ id: 1, date: "2026-10-11", class: "IOM" }, { id: 2, date: "2026-10-11", class: "DF95" }, { id: 3, date: "2026-11-01", class: "IOM" }], reg);
  assert.deepEqual(r.updates, [{ id: 1, conflicts: "A", confRegId: "5" }, { id: 2, conflicts: "", confRegId: "" }, { id: 3, conflicts: "", confRegId: "" }]);
  assert.equal(r.datesWithConflicts, 1);
  assert.equal(extractEventId("https://radiosailing.org.au/results/99/"), "99");
});
