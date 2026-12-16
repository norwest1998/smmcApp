// Series registration (seriesRegistration.html): members enter a series that needs entry (Series.entry_required), by boat or by member.
// Identity always comes from the signed-in user, never from the request. Port of the old dataGateway/seriesRegistration.js.
const crypto = require("crypto");
const D = require("../scoring/data");
const { audit } = require("../access");

const SERIES_OPEN = ["open", "confirmed"];                // statuses that still accept entries (Closed and Cancelled do not)
const norm = v => String(v ?? "").trim().toLowerCase();
const isTrue = v => v === true || String(v).trim().toUpperCase() === "TRUE" || v === 1;
const list = v => String(v || "").split(",").map(x => x.trim()).filter(Boolean);
const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim();
const fail = e => ({ success: false, error: "Error: " + (e.message || e) });

function toDate(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (dmy) return new Date(+dmy[3], +dmy[2] - 1, +dmy[1]);
  const d = new Date(s.replace(/\//g, "-").slice(0, 10) + "T00:00:00");
  return isNaN(d) ? null : d;
}

/** Signed-in email to { id, name } from Members (by email, else by the user's name). Null when there is no member row. */
function memberFor(db, user) {
  let m = db.prepare("SELECT id, member_name FROM members WHERE lower(trim(email)) = ?").get(norm(user.email));
  if (!m && user.name) m = db.prepare("SELECT id, member_name FROM members WHERE lower(trim(member_name)) = ?").get(norm(user.name));
  return m && String(m.id || "").trim() ? { id: String(m.id).trim(), name: String(m.member_name || "").trim() } : null;
}
const myBoats = (db, name) => db.prepare("SELECT * FROM class_members WHERE trim(boat_id) <> ''").all().filter(b => isTrue(b.active) && norm(b.member) === norm(name));

/** The racing format's valid classes (ClassIDs); empty = any. */
function classAllowed(db, boatClass, fmt) {
  const allowed = list(fmt && fmt.allowed_class_ids);
  if (!allowed.length) return true;
  const c = db.prepare("SELECT class_id FROM classes WHERE lower(trim(class_id)) = ? OR lower(trim(class_name)) = ?").get(norm(boatClass), norm(boatClass));
  return !c || allowed.includes(String(c.class_id).trim());
}
function boatEligible(db, boat, series, fmt) {
  const allowed = list(series.allowed_classes);
  if (allowed.length && !allowed.some(c => norm(c) === norm(boat.class))) return false;
  return !fmt || classAllowed(db, boat.class, fmt);
}
const boatHandicap = (boat, series) => list(series.allowed_classes).length ? boat.handicap : (String(boat.gh_hcap ?? "") !== "" ? boat.gh_hcap : boat.handicap);

/** Registration closes at the end of the day of race N of the series (reg_close_after_race, default 3). */
function regState(db, series, season) {
  const required = isTrue(series.entry_required), status = String(series.reg_status || "").trim() || "Open", afterRace = parseInt(series.reg_close_after_race, 10) || 3;
  const y = parseInt(season, 10), start = new Date(y, 6, 1), end = new Date(y + 1, 6, 1);
  const ev = db.prepare("SELECT date FROM events WHERE lower(trim(series_id)) = ?").all(norm(series.id)).map(r => toDate(r.date)).filter(d => d && d >= start && d < end).sort((a, b) => a - b);
  let closesOn = null;
  if (ev.length >= afterRace) { closesOn = new Date(ev[afterRace - 1]); closesOn.setHours(23, 59, 59, 999); }
  return { required, status, afterRace, closesOn, open: required && SERIES_OPEN.includes(norm(status)) && (!closesOn || new Date() <= closesOn) };
}
const fmtOf = (db, series) => db.prepare("SELECT * FROM racing_formats WHERE trim(format_id) = ?").get(String(series.format_id || "").trim());

/** Everything the member page needs, for the signed-in member only. */
function seriesOverview(p, { db, user }) {
  try {
    const season = D.season(db), me = memberFor(db, user), boats = me ? myBoats(db, me.name) : [];
    const entries = db.prepare("SELECT * FROM series_entries WHERE trim(season) = ?").all(season);
    const values = db.prepare("SELECT * FROM series").all().filter(r => isTrue(r.entry_required) && norm(r.reg_status) !== "cancelled").map(r => {
      const st = regState(db, r, season), fmt = fmtOf(db, r), mine = entries.filter(e => same(e.series_id, r.id));
      return { id: String(r.id).trim(), name: r.series_name, class: list(r.allowed_classes).join(", ") || "Mixed fleet", type: /boat/i.test(String(r.entry_type)) ? "By boat" : "By member",
        format: fmt ? fmt.name : "", status: st.status, open: st.open, closeAfterRace: st.afterRace, closesOn: st.closesOn ? st.closesOn.toISOString() : "",
        minEntries: Number(r.min_entries) || 0, entryCount: mine.filter(e => norm(e.status) === "entered").length,
        boats: boats.filter(b => boatEligible(db, b, r, fmt)).map(b => ({ boatId: String(b.boat_id).trim(), sailNo: b.sail_no, model: b.model, class: b.class })),
        myEntries: me ? mine.filter(e => same(e.member_id, me.id)).map(e => ({ entryId: e.entry_id, boatId: String(e.boat_id).trim(), status: e.status })) : [] };
    });
    return { success: true, values };
  } catch (e) { return fail(e); }
}

function registerSeries(p, { db, user }) {
  try {
    if (!user || !user.email) throw new Error("Unauthorized");
    const season = D.season(db), me = memberFor(db, user);
    if (!me) throw new Error("No member record (with a MemberID) found for your login.");
    const series = db.prepare("SELECT * FROM series WHERE trim(id) = ?").get(String(p.regattaId ?? p.seriesId ?? "").trim());
    if (!series) throw new Error("Unknown series.");
    const st = regState(db, series, season);
    if (!st.required) throw new Error("This series does not require entry.");
    if (!st.open) throw new Error("Registration for this series is closed.");
    const boat = myBoats(db, me.name).find(b => same(b.boat_id, p.boatId));
    if (!boat) throw new Error("That boat is not an active boat registered to you.");
    if (!boatEligible(db, boat, series, fmtOf(db, series))) throw new Error("This boat is not eligible for this series (class or racing format).");

    return db.transaction(() => {
      const rows = db.prepare("SELECT * FROM series_entries WHERE trim(series_id) = ?").all(String(series.id).trim());
      if (!/boat/i.test(String(series.entry_type)) && rows.find(e => same(e.member_id, me.id) && same(e.season, season) && norm(e.status) === "entered" && !same(e.boat_id, boat.boat_id)))
        throw new Error("You are already entered in this series with another boat. Withdraw that entry first.");
      const now = new Date().toISOString(), hcap = Number(boatHandicap(boat, series));
      const h = Number.isFinite(hcap) && String(boatHandicap(boat, series) ?? "") !== "" ? hcap : null;
      const dup = rows.find(e => same(e.boat_id, boat.boat_id) && (same(e.season, season) || same(e.season, "")));   // this boat, this season (or a results-created row with no season yet)
      if (dup && norm(dup.status) === "entered") throw new Error("This boat is already entered.");
      if (dup) {                                           // re-enter after a withdrawal, or claim a results-created row
        const blank = dup.starting_handicap === null || dup.starting_handicap === "";
        db.prepare("UPDATE series_entries SET status = 'Entered', timestamp = ?, member_id = ?, season = ?" + (blank ? ", starting_handicap = ?, current_handicap = ?" : "") + " WHERE entry_id = ?")
          .run(...[now, me.id, season, ...(blank ? [h, h] : []), dup.entry_id]);
        audit(db, user, "update", "racing", "SeriesEntries", dup.entry_id, "Status", dup.status || "", "Entered");
        return { success: true, entryId: dup.entry_id, status: "Entered" };
      }
      const id = "SE-" + crypto.randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
      db.prepare("INSERT INTO series_entries (entry_id, series_id, member_id, boat_id, starting_handicap, current_handicap, status, season, timestamp) VALUES (?,?,?,?,?,?,?,?,?)")
        .run(id, String(series.id).trim(), me.id, String(boat.boat_id).trim(), h, h, "Entered", season, now);   // handicap frozen at entry; results processing updates the current one
      audit(db, user, "append", "racing", "SeriesEntries", id, "", "", { seriesId: series.id, memberId: me.id, boatId: boat.boat_id, season });
      return { success: true, entryId: id, status: "Entered" };
    })();
  } catch (e) { return fail(e); }
}

function withdrawSeries(p, { db, user }) {
  try {
    const me = memberFor(db, user), e = db.prepare("SELECT * FROM series_entries WHERE trim(entry_id) = ?").get(String(p.entryId ?? "").trim());
    if (!me || !e || !same(e.member_id, me.id)) throw new Error("Entry not found.");   // own entries only
    if (norm(e.status) === "withdrawn") return { success: true, status: "Withdrawn" };
    const series = db.prepare("SELECT * FROM series WHERE trim(id) = ?").get(String(e.series_id).trim());
    if (!series) throw new Error("Unknown series.");
    if (!regState(db, series, String(e.season || "").trim() || D.season(db)).open) throw new Error("Registration has closed. Contact the race coordinator to withdraw.");
    db.prepare("UPDATE series_entries SET status = 'Withdrawn' WHERE entry_id = ?").run(e.entry_id);
    audit(db, user, "update", "racing", "SeriesEntries", e.entry_id, "Status", e.status, "Withdrawn");
    return { success: true, status: "Withdrawn" };
  } catch (e) { return fail(e); }
}

module.exports = { seriesOverview, registerSeries, withdrawSeries };
