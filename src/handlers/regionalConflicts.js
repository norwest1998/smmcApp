// runRegionalConflicts (admin/coord). Scrapes radiosailing.org.au, refreshes regional_events and
// fills events.regional_conflicts / events.conf_reg_id. Replaces the Upcoming Events sheet copy (Home reads events directly).
const { parseEvents, assignConflicts } = require("../regional");
const { toDate } = require("./calendar");
const iso = d => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const URLS = { future: "https://radiosailing.org.au/events", past: "https://radiosailing.org.au/results" };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";

async function scrape(fetchFn, url) {
  try {
    const r = await fetchFn(url, { headers: { "User-Agent": UA } });
    return parseEvents(await r.text());
  } catch (e) { console.warn("regional scrape failed", url, e.message); return null; }
}

async function runRegionalConflicts(_payload, { db, user, fetch: fetchFn = fetch }) {
  if (!["coord", "editor", "admin"].includes(user && user.role)) return { success: false, code: "FORBIDDEN", error: "Forbidden" };
  const future = await scrape(fetchFn, URLS.future), past = await scrape(fetchFn, URLS.past);
  if (future === null && past === null) return { success: false, error: "Could not reach radiosailing.org.au" };
  const regional = [...(future || []), ...(past || [])];

  const rows = db.prepare("SELECT hex_key AS id, date, class FROM events").all().map(r => ({ ...r, date: iso(toDate(r.date)) }));
  const { updates, datesWithConflicts, totalConflictsFound } = assignConflicts(rows, regional);
  const upd = db.prepare("UPDATE events SET regional_conflicts = ?, conf_reg_id = ? WHERE hex_key = ?");

  db.transaction(() => {
    if (future !== null) { // keep the last good list if the events page failed
      db.prepare("DELETE FROM regional_events").run();
      const ins = db.prepare("INSERT INTO regional_events (date, name, class, state, url) VALUES (?, ?, ?, ?, ?)");
      future.forEach(e => ins.run(e.date, e.name, e.class, e.state, e.url));
    }
    for (const u of updates) upd.run(u.conflicts, u.confRegId, u.id);
  })();
  return { success: true, datesWithConflicts, totalConflictsFound };
}

module.exports = runRegionalConflicts;
