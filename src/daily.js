// Runs a job once a day, from a set hour (Sydney time). The last day it ran is kept in settings, so a restart neither repeats nor skips the day.
const TZ = "Australia/Sydney";
const sydney = (now = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(now).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
};
async function runDaily({ db }, name, hour, fn, now = new Date()) {
  const s = sydney(now), key = "job." + name + ".last";
  if (s.hour < hour) return false;
  const last = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  if (last && last.value === s.day) return false;
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)").run(key, s.day);   // claimed before running: a failure waits for tomorrow, never sends twice
  await fn();
  return true;
}
/** Checks every 15 minutes whether the daily job is due. Returns the stop function. */
function startDaily(ctx, name, hour, fn) {
  const t = setInterval(() => { runDaily(ctx, name, hour, fn).catch(e => console.error(name + ":", e.message)); }, 15 * 60e3);
  t.unref && t.unref();
  return () => clearInterval(t);
}
module.exports = { sydney, runDaily, startDaily, TZ };
