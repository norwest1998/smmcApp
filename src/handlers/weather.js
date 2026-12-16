// Weather gateway actions. getWeatherForecast is public (Home's weather card); refreshWeather is admin only and runs a load now.
const { JOBS } = require("../weather");

const getWeatherForecast = (_p, { db }) => ({
  success: true,
  forecast: db.prepare("SELECT * FROM weather_daily_forecast ORDER BY \"date\" LIMIT 7").all(),
  current: db.prepare("SELECT * FROM weather_current LIMIT 1").get() || null,
});
getWeatherForecast.public = true;

/** payload: { what: "daily" | "hourly" | "actual" | "current", day?: "YYYY-MM-DD" (actual only, to back-fill a past day) } */
const refreshWeather = async (p, ctx) => {
  const job = JOBS[String(p.what || "daily")];
  if (!job) return { success: false, error: "what must be daily, hourly, actual or current" };
  if (p.day && !/^\d{4}-\d{2}-\d{2}$/.test(p.day)) return { success: false, error: "day must be YYYY-MM-DD" };
  try { return { success: true, result: await job(ctx, p.day) }; } catch (e) { return { success: false, error: "Weather load failed: " + e.message }; }
};
refreshWeather.admin = true;

module.exports = { getWeatherForecast, refreshWeather };
