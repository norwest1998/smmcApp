// exportToCalendar: port of syncEventToGoogleCalendar (Apps Script "addToGoogle.js"). Adds one event to the Google
// calendar "Regattas - <Class>", records the calendar name in events.calendar_synced.
const gcalDefault = require("../gcal");
const TZ = "Australia/Sydney";
const s = v => String(v ?? "").trim();
const hhmm = v => { const m = s(v).match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, "0") + ":" + m[2] : ""; };

function buildEvent(e) {
  const date = s(e.rescheduled_date || e.date).slice(0, 10), st = hhmm(e.start), fin = hhmm(e.finish);
  const title = `${s(e.class)} ${s(e.regatta_type)} (Round ${s(e.round_no) || "N/A"})`;
  const description = `HexKey: ${s(e.hex_key)}\nSeason: ${s(e.season)}\nConflicts: ${s(e.regional_conflicts)}`;
  if (!st) {   // no times: all-day event (end date is exclusive)
    const d = new Date(date + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 1);
    return { summary: title, description, start: { date }, end: { date: d.toISOString().slice(0, 10) } };
  }
  return { summary: title, description, start: { dateTime: `${date}T${st}:00`, timeZone: TZ }, end: { dateTime: `${date}T${fin || st}:00`, timeZone: TZ } };
}

async function exportToCalendar(p, ctx) {
  try {
    const key = s(p.hexKey); if (!key) return { success: false, error: "Error: hexKey is required" };
    const e = ctx.db.prepare("SELECT * FROM events WHERE trim(hex_key) = ?").get(key);
    if (!e) return { success: false, error: "Error: event not found: " + key };
    if (!s(e.class) || !s(e.date)) return { success: false, error: "Error: event needs a class and a date" };
    const gcal = ctx.gcal || gcalDefault, calName = "Regattas - " + s(e.class);
    let count = 0;
    if (!s(e.calendar_synced) || p.force) {
      const calId = await gcal.findOrCreateCalendar(calName, { tz: TZ, shareWith: ctx.config.gcalShareWith });
      await gcal.insertEvent(calId, buildEvent(e));
      ctx.db.prepare("UPDATE events SET calendar_synced = ? WHERE trim(hex_key) = ?").run(calName, key);
      count = 1;
    }
    return { success: true, count, calendar: calName };
  } catch (err) { return { success: false, error: "Error: " + err.message }; }
}
exportToCalendar.admin = true;   // ASSUMPTION: committee/admin only; relax if editors use the button
module.exports = { exportToCalendar, buildEvent };
