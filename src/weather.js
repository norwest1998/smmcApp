// Weather data load (Apps Script "Weather Data" project, ported). Open-Meteo, no API key.
// Fills weather_daily_forecast, weather_hourly_forecast, weather_hourly_actual and weather_current.
// Wind is requested in knots (as in Apps Script); it is stored in the wind_kmh / wind_speed columns to match imported history.
const HOURLY = "temperature_2m,apparent_temperature,relative_humidity_2m,rain,wind_speed_10m,wind_direction_10m,pressure_msl,wet_bulb_temperature_2m,uv_index";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive";
const n = v => (v === undefined || v === null || Number.isNaN(v) ? null : v);

/** Local date parts in a time zone: { date: "YYYY-MM-DD", hour, minute, dow (0 = Sunday) }. */
function localParts(tz, d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
function addDays(ymd, k) { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); }

async function getJson(ctx, base, params) {
  const url = base + "?" + new URLSearchParams({ latitude: ctx.config.weatherLat, longitude: ctx.config.weatherLon, timezone: ctx.config.weatherTz, wind_speed_unit: "kn", ...params });
  const r = await (ctx.fetch || fetch)(url);
  if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
  const j = await r.json();
  if (j.error) throw new Error("Open-Meteo: " + (j.reason || "error"));
  return j;
}

function hourlyRows(h) {
  return (h.time || []).map((t, i) => [t.replace("T", " "), n(h.wind_direction_10m[i]), n(h.wind_speed_10m[i]), n(h.temperature_2m[i]), n(h.apparent_temperature[i]),
    n(h.relative_humidity_2m[i]), n(h.rain[i]), n(h.pressure_msl[i]), n(h.wet_bulb_temperature_2m[i]), n(h.uv_index[i])]);
}
function storeHourly(db, table, rows, replaceAll) {
  const ins = db.prepare(`INSERT OR REPLACE INTO ${table} ("at", wind_direction, wind_kmh, temp_c, feels_like_c, humidity_pct, rain_mm, pressure_hpa, wet_temp, uv_index) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  db.transaction(() => { if (replaceAll) db.prepare(`DELETE FROM ${table}`).run(); for (const r of rows) ins.run(...r); })();
  return rows.length;
}

/** 7-day daily forecast (today + 6). On Friday and Saturday it also refreshes the hourly forecast, as before. */
async function refreshDaily(ctx) {
  const today = localParts(ctx.config.weatherTz).date;
  const j = await getJson(ctx, FORECAST_URL, { start_date: today, end_date: addDays(today, 6),
    daily: "weather_code,uv_index_max,precipitation_sum,wind_speed_10m_max,wind_speed_10m_mean,winddirection_10m_dominant,temperature_2m_min,temperature_2m_max" });
  const d = j.daily;
  if (!d || !d.time || !d.time.length) throw new Error("No daily data returned");
  const ins = ctx.db.prepare("INSERT OR REPLACE INTO weather_daily_forecast (\"date\", weather_code, uv_index_max, precipitation_sum, wind_speed_10m_max, wind_speed_10m_mean, winddirection_10m_dominant, temperature_2m_min, temperature_2m_max) VALUES (?,?,?,?,?,?,?,?,?)");
  ctx.db.transaction(() => {
    ctx.db.prepare("DELETE FROM weather_daily_forecast").run();
    d.time.forEach((t, i) => ins.run(t, n(d.weather_code[i]), n(d.uv_index_max[i]), n(d.precipitation_sum[i]), n(d.wind_speed_10m_max[i]), n(d.wind_speed_10m_mean[i]),
      n(d.winddirection_10m_dominant[i]), n(d.temperature_2m_min[i]), n(d.temperature_2m_max[i])));
  })();
  const out = { daily: d.time.length };
  const dow = localParts(ctx.config.weatherTz).dow;
  if (dow === 5 || dow === 6) out.hourly = await refreshHourlyForecast(ctx);
  return out;
}

/** Hourly forecast for today and tomorrow. */
async function refreshHourlyForecast(ctx) {
  const today = localParts(ctx.config.weatherTz).date;
  const j = await getJson(ctx, FORECAST_URL, { start_date: today, end_date: addDays(today, 1), hourly: HOURLY });
  if (!j.hourly || !j.hourly.time || !j.hourly.time.length) throw new Error("No hourly data returned");
  return storeHourly(ctx.db, "weather_hourly_forecast", hourlyRows(j.hourly), true);
}

/** Observed hours. No day = today up to the current hour (forecast API); a past day = the archive API. Rows accumulate: they are never cleared. */
async function captureActual(ctx, day) {
  const now = localParts(ctx.config.weatherTz);
  const d = day || now.date;
  const past = d < now.date;
  const j = await getJson(ctx, past ? ARCHIVE_URL : FORECAST_URL, { start_date: d, end_date: d, hourly: HOURLY });
  const h = j.hourly;
  if (!h || !h.time || !h.time.length) throw new Error("No data returned for " + d);
  let rows = hourlyRows(h);
  if (!past) rows = rows.filter(r => r[0] <= `${d} ${String(now.hour).padStart(2, "0")}:00`);   // later hours are forecast, not actual
  return storeHourly(ctx.db, "weather_hourly_actual", rows, false);
}

/** Current conditions, one row (weather_current keeps only the latest). */
async function refreshCurrent(ctx) {
  const j = await getJson(ctx, FORECAST_URL, { current: "temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,uv_index" });
  const c = j.current;
  if (!c || c.temperature_2m === undefined) throw new Error("No current data returned");
  ctx.db.transaction(() => {
    ctx.db.prepare("DELETE FROM weather_current").run();
    ctx.db.prepare("INSERT INTO weather_current (\"date\", temperature_2m, apparent_temperature, relative_humidity_2m, precipitation, weather_code, cloud_cover, wind_speed_10m, wind_direction_10m, uv_index) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(c.time, n(c.temperature_2m), n(c.apparent_temperature), n(c.relative_humidity_2m), n(c.precipitation), n(c.weather_code), n(c.cloud_cover), n(c.wind_speed_10m), n(c.wind_direction_10m), n(c.uv_index));
  })();
  return 1;
}

const JOBS = { daily: refreshDaily, hourly: refreshHourlyForecast, actual: captureActual, current: refreshCurrent };

/**
 * In-process scheduler (replaces Apps Script time triggers). Checks every minute, Sydney time by default:
 *  - daily forecast + current at WEATHER_DAILY_HOUR (default 5), also once at start-up if today's forecast is missing
 *  - actuals at WEATHER_ACTUAL_HOUR (default 21, after the race windows)
 * A failed run retries every 30 minutes, up to 4 times. Returns a stop function.
 */
function startWeatherJobs({ db, config, fetch: f, log = console.log, intervalMs = 60000 }) {
  const ctx = { db, config, fetch: f }, done = new Set(), tries = {};
  const run = async (name, key, fn) => {
    if (done.has(key)) return;
    const at = Date.now();
    if (tries[key] && at < tries[key].next) return;
    try { await fn(); done.add(key); log(`weather ${name} ok`); }
    catch (e) {
      const t = tries[key] = { count: ((tries[key] || {}).count || 0) + 1 };
      t.next = at + 30 * 60000;
      if (t.count >= 4) done.add(key);
      log(`weather ${name} failed (${t.count}/4): ${e.message}`);
    }
  };
  const tick = async () => {
    const now = localParts(config.weatherTz);
    const missed = !db.prepare("SELECT 1 FROM weather_daily_forecast WHERE \"date\" = ?").get(now.date);
    if ((now.hour >= config.weatherDailyHour && now.hour < config.weatherActualHour && missed) || (now.hour === config.weatherDailyHour && now.minute < 5)) {
      await run("daily", "daily:" + now.date, async () => { await refreshDaily(ctx); await refreshCurrent(ctx); });
    }
    if (now.hour >= config.weatherActualHour) await run("actual", "actual:" + now.date, () => captureActual(ctx));
  };
  if (!config.weatherJobs) return () => {};
  const id = setInterval(() => tick().catch(e => log("weather tick: " + e.message)), intervalMs);
  id.unref();
  tick().catch(e => log("weather tick: " + e.message));
  return () => clearInterval(id);
}

module.exports = { refreshDaily, refreshHourlyForecast, captureActual, refreshCurrent, startWeatherJobs, JOBS, localParts, addDays };
