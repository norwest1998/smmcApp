const test = require("node:test");
const assert = require("node:assert");
const A = require("../src/arya");

const series = { resolvedFormat: { scoringSystem: "Low Point", discardsRule: "", raceSpecs: [{ raceType: "scratch", count: 3, weight: 1 }] } };
const parsed = { date: "2027-02-13", competitorCount: 2, races: [{ positions: ["a", "b"] }, { positions: ["b", "a"] }, { positions: ["a"], dnf: ["b"] }] };
const ranked = [
  { rank: 1, boatId: "a", member: "Alex", sail: "07", racescore: [1, 2, 1], placements: [1, 2, 1], discards: [false, true, false] },
  { rank: 2, boatId: "b", member: "Sam", sail: "21", racescore: [2, 1, 3], placements: [2, 1, "DNF"], discards: [] }];

test("results upload payload: sail as string, points per race, codes and discards", () => {
  const p = A.buildResultsPayload(null, { ev: { arya_event_id: "23001" }, parsed, ranked, series });
  assert.equal(p.event_id, 23001); assert.equal(p.race_count, 3); assert.equal(p.result_date, "2027-02-13");
  assert.deepEqual(p.competitors[0], { position: 1, name: "Alex", sail_number: "07", races: { r1: 1, r2: 2, r3: 1 }, discarded_races: [2] });
  assert.deepEqual(p.competitors[1].race_codes, { r3: "DNF" });
});

test("results upload payload: a race a boat did not sail is DNC; one competitor is refused", () => {
  const p = A.buildResultsPayload(null, { ev: { arya_event_id: "1" }, parsed: { ...parsed, races: [{ positions: ["a"] }] }, ranked, series });
  assert.equal(p.competitors[1].race_codes.r1, "DNC"); assert.equal(p.competitors[1].races.r1, 3);
  assert.throws(() => A.buildResultsPayload(null, { ev: { arya_event_id: "1" }, parsed, ranked: ranked.slice(0, 1), series }), /two competitors/);
});
