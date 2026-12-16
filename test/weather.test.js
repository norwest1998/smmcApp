const test = require("node:test");
const assert = require("node:assert");
const { openDb } = require("../src/db");
const W = require("../src/weather");
const H = require("../src/handlers/weather");

const config = { weatherLat: -33.7312, weatherLon: 150.9629, weatherTz: "Australia/Sydney", weatherJobs: true, weatherDailyHour: 5, weatherActualHour: 21 };
const day = W.localParts(config.weatherTz).date;
const hours = (d, k = 24) => Array.from({ length: k }, (_, i) => `${d}T${String(i).padStart(2, "0")}:00`);
const hourly = (d, k) => { const time = hours(d, k), f = v => time.map(() => v);
  return { time, temperature_2m: f(20), apparent_temperature: f(19), relative_humidity_2m: f(60), rain: f(0), wind_speed_10m: f(12), wind_direction_10m: f(180), pressure_msl: f(1015), wet_bulb_temperature_2m: f(15), uv_index: f(0) }; };
const fakeFetch = calls => async url => {
  calls.push(String(url));
  const u = new URL(url), q = Object.fromEntries(u.searchParams);
  let body;
  if (q.daily) { const time = Array.from({ length: 7 }, (_, i) => W.addDays(q.start_date, i)); const f = v => time.map(() => v);
    body = { daily: { time, weather_code: f(2), uv_index_max: f(9), precipitation_sum: f(0), wind_speed_10m_max: f(15), wind_speed_10m_mean: f(10), winddirection_10m_dominant: f(90), temperature_2m_min: f(14), temperature_2m_max: f(24) } };
  } else if (q.current) body = { current: { time: `${day}T10:00`, temperature_2m: 21, apparent_temperature: 20, relative_humidity_2m: 55, precipitation: 0, weather_code: 1, cloud_cover: 10, wind_speed_10m: 8, wind_direction_10m: 200, uv_index: 5 } };
  else body = { hourly: hourly(q.start_date, 24) };
  return { ok: true, json: async () => body };
};
const ctx = calls => ({ db: openDb(":memory:"), config, fetch: fakeFetch(calls) });

test("daily forecast stores 7 days and replaces the old ones", async () => {
  const c = ctx([]);
  await W.refreshDaily(c); await W.refreshDaily(c);
  assert.strictEqual(c.db.prepare("SELECT count(*) n FROM weather_daily_forecast").get().n, 7);
  assert.strictEqual(c.db.prepare("SELECT temperature_2m_max t FROM weather_daily_forecast").get().t, 24);
});

test("actuals keep only elapsed hours, accumulate, and a past day uses the archive API", async () => {
  const calls = [], c = ctx(calls);
  await W.captureActual(c);
  const stored = c.db.prepare("SELECT count(*) n FROM weather_hourly_actual").get().n;
  assert.ok(stored >= 1 && stored <= 24);
  await W.captureActual(c, "2026-01-03");
  assert.ok(calls[1].startsWith("https://archive-api.open-meteo.com/"));
  assert.strictEqual(c.db.prepare("SELECT count(*) n FROM weather_hourly_actual").get().n, stored + 24);
  assert.strictEqual(c.db.prepare("SELECT wind_kmh w FROM weather_hourly_actual LIMIT 1").get().w, 12);
});

test("zero values are kept as 0, not blanked", async () => {
  const c = ctx([]);
  await W.captureActual(c, "2026-01-03");
  assert.strictEqual(c.db.prepare("SELECT rain_mm r FROM weather_hourly_actual WHERE \"at\" = '2026-01-03 00:00'").get().r, 0);
});

test("current keeps a single row", async () => {
  const c = ctx([]);
  await W.refreshCurrent(c); await W.refreshCurrent(c);
  assert.strictEqual(c.db.prepare("SELECT count(*) n FROM weather_current").get().n, 1);
});

test("handlers: public forecast, admin refresh, bad input", async () => {
  const c = ctx([]);
  assert.ok(H.getWeatherForecast.public && H.refreshWeather.admin);
  assert.deepStrictEqual((await H.refreshWeather({ what: "nope" }, c)).success, false);
  assert.deepStrictEqual((await H.refreshWeather({ what: "actual", day: "yesterday" }, c)).success, false);
  assert.strictEqual((await H.refreshWeather({ what: "daily" }, c)).success, true);
  assert.strictEqual(H.getWeatherForecast({}, c).forecast.length, 7);
});

test("a failed fetch reports an error and writes nothing", async () => {
  const c = { ...ctx([]), fetch: async () => ({ ok: false, status: 500 }) };
  const r = await H.refreshWeather({ what: "daily" }, c);
  assert.strictEqual(r.success, false);
  assert.strictEqual(c.db.prepare("SELECT count(*) n FROM weather_daily_forecast").get().n, 0);
});
