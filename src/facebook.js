// Facebook posting (replaces the Apps Script "facebook posting" project).
// Results cards and event notices are drawn on the server as SVG and turned into PNG (resvg), then posted to the page with the Graph API.
// The queue is the media/Queue sheet (table post_queue): PENDING -> PROCESSING -> POSTED or FAILED; event notices start as DRAFT.
// Needs FB_PAGE_ID and FB_PAGE_ACCESS_TOKEN in .env. Not tested against the real Graph API from the sandbox.
const D = require("./scoring/data");
const E = require("./scoring/engine");

const s = v => String(v ?? "").trim();
const esc = v => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "Segoe UI, Helvetica Neue, Helvetica, Arial, sans-serif";
const NAVY = "#071b2c", TEAL = "#5eead4";

function clubInfo(config = {}) {
  const c = config.club || {};
  return { name: c.name || "Sydney Maritime Modellers Club", venue: c.venue || "SMMC Regatta Lake", website: c.website || "https://www.smmc.org.au",
    facebook: c.facebook || "", whatsApp: c.whatsApp || "", email: c.email || "info@smmc.org.au" };
}
const configured = config => !!(config.fbPageId && config.fbPageToken);

/** Local Sydney-style date parts: { date: "YYYY-MM-DD", hour, dow } */
function localParts(tz, d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short" })
    .formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, dow: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}
const addDays = (ymd, k) => { const d = new Date(ymd + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const dmy = ymd => { const m = s(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : s(ymd); };
const longDate = ymd => { const m = s(ymd).match(/^(\d{4})-(\d{2})-(\d{2})/); if (!m) return s(ymd);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }); };

/* ---------- the stored round behind a results post ---------- */

/** The stored round of an event, re-scored by the engine. ref is the event's hex key (also what the Apps Script queue held in HexKey). */
function storedRound(db, ref) {
  const key = s(ref);
  const round = key && db.prepare("SELECT * FROM rounds WHERE lower(trim(event_id)) = lower(?)").get(key);
  if (!round) throw new Error("No stored round for " + (key || "(nothing)"));
  const series = D.context(db).seriesById[s(round.series_id).toLowerCase()];
  const parsed = series && D.rebuildParsed(db, round);
  if (!parsed) throw new Error("Round cannot be rebuilt");
  parsed.eventID = round.event_id; parsed.date = round.race_date; D.applySeries(parsed, series); series.participation = D.participationFor(series);
  return { round, series, parsed, ranked: E.scoreRound(parsed, [], series).ranked };
}

/** Rows for the card: each competitor with a display value per race (dropped scores in brackets, codes where a boat did not finish). */
function cardData(db, ref) {
  const { round, series, parsed, ranked } = storedRound(db, ref);
  const races = parsed.races || [], n = races.length;
  const inRace = (race, id) => [race.positions, race.dns, race.dnf, race.raceRO].some(l => (l || []).indexOf(id) > -1);
  const rows = ranked.map(sc => {
    let k = -1;
    const cells = races.map(race => {
      if (!inRace(race, sc.boatId)) return { text: "DNC", dropped: false };
      k++;
      const p = sc.placements[k], code = typeof p === "string" ? p.toUpperCase() : "";
      const val = sc.racescore[k], text = code ? `${code}` : String(val);
      return { text: sc.discards && sc.discards[k] ? `(${text})` : text, dropped: !!(sc.discards && sc.discards[k]) };
    });
    return { rank: sc.rank, sail: s(sc.sail), name: s(sc.member), cells, net: sc.net };
  });
  return { title: s(series.name), date: s(round.race_date).slice(0, 10), roundNo: s(round.round_no), races: n, rows, notes: s(round.notes) };
}

/** The overall table of a series (used for match racing finals): standings from stored rounds. */
function overallData(db, seriesId, season) {
  const sid = s(seriesId), mr = db.prepare("SELECT * FROM match_results WHERE lower(trim(series_id)) = ? AND trim(season) = ? ORDER BY place").all(sid.toLowerCase(), s(season));
  const name = (db.prepare("SELECT series_name FROM series WHERE lower(trim(id)) = ?").get(sid.toLowerCase()) || {}).series_name || sid;
  if (mr.length) {   // match racing: final places
    return { title: name, date: "", roundNo: "", races: 0, overall: true, season: s(season), notes: "", rows: mr.map(r => ({ rank: r.place, sail: "", name: s(r.skipper), cells: [], net: r.total_points })) };
  }
  const st = D.standings(db, sid, season);
  const rows = (st.rows || []).map(r => ({ rank: r.rank, sail: s(r.sail), name: s(r.member), net: r.net,
    cells: (r.scores || []).map((v, j) => ({ text: typeof v === "number" ? String(v) : "", dropped: !!(r.drops && r.drops[j]) })) }));
  return { title: st.series.name, date: "", roundNo: "", races: (st.rounds || []).length, rows, notes: "", season: st.season, overall: true };
}

/* ---------- drawing ---------- */

/** A professional results card (1200 px wide). Pure: data in, SVG text out. */
function resultsSvg(data, info) {
  const W = 1200, pad = 40, headH = 150, rowH = 44, foot = 56;
  const n = Math.min(data.races, 14), shown = data.rows.slice(0, 24);
  const posW = 70, sailW = 90, netW = 90, nameW = 300;
  const raceW = n ? Math.max(48, Math.min(78, Math.floor((W - pad * 2 - posW - sailW - nameW - netW) / n))) : 0;
  const tableW = posW + sailW + nameW + n * raceW + netW, x0 = Math.round((W - tableW) / 2);
  const tableH = rowH * (shown.length + 1), H = headH + tableH + foot + 30;
  const colX = { pos: x0, sail: x0 + posW, name: x0 + posW + sailW, race: x0 + posW + sailW + nameW, net: x0 + posW + sailW + nameW + n * raceW };
  const medal = ["#e6b422", "#b8c2cc", "#c98a4b"];
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`,
    `<defs><linearGradient id="hd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b2f4d"/><stop offset="1" stop-color="${NAVY}"/></linearGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="#f3f7fa"/>`,
    `<rect width="${W}" height="${headH}" fill="url(#hd)"/><rect y="${headH - 5}" width="${W}" height="5" fill="${TEAL}"/>`,
    `<text x="${pad}" y="46" font-size="17" font-weight="700" letter-spacing="3" fill="${TEAL}">${esc(info.name.toUpperCase())}</text>`,
    `<text x="${pad}" y="94" font-size="40" font-weight="700" fill="#ffffff">${esc(data.title)}</text>`,
    `<text x="${pad}" y="128" font-size="20" fill="#cfe3ee">${esc([data.overall ? "Overall results" + (data.season ? " " + data.season : "") : "Round " + data.roundNo, data.date ? longDate(data.date) : ""].filter(Boolean).join("   •   "))}</text>`];
  // header row
  const ty = headH + 18;
  out.push(`<rect x="${x0}" y="${ty}" width="${tableW}" height="${rowH}" rx="6" fill="${NAVY}"/>`);
  const th = (x, w, t, anchor = "middle") => out.push(`<text x="${anchor === "start" ? x + 14 : x + w / 2}" y="${ty + 29}" font-size="16" font-weight="700" fill="#ffffff" text-anchor="${anchor}">${esc(t)}</text>`);
  th(colX.pos, posW, "Pos"); th(colX.sail, sailW, "Sail"); th(colX.name, nameW, "Competitor", "start");
  for (let i = 0; i < n; i++) th(colX.race + i * raceW, raceW, "R" + (i + 1));
  th(colX.net, netW, data.overall ? "Pts" : "Net");
  shown.forEach((r, i) => {
    const y = ty + rowH * (i + 1), ink = "#10283a";
    out.push(`<rect x="${x0}" y="${y}" width="${tableW}" height="${rowH}" fill="${i % 2 ? "#e9f0f5" : "#ffffff"}"/>`);
    if (i < 3) {
      out.push(`<circle cx="${colX.pos + posW / 2}" cy="${y + rowH / 2}" r="15" fill="${medal[i]}"/>`,
        `<text x="${colX.pos + posW / 2}" y="${y + 29}" font-size="17" font-weight="700" fill="#ffffff" text-anchor="middle">${esc(r.rank)}</text>`);
    } else out.push(`<text x="${colX.pos + posW / 2}" y="${y + 29}" font-size="17" font-weight="600" fill="${ink}" text-anchor="middle">${esc(r.rank)}</text>`);
    out.push(`<text x="${colX.sail + sailW / 2}" y="${y + 29}" font-size="17" fill="#4b6577" text-anchor="middle">${esc(r.sail)}</text>`,
      `<text x="${colX.name + 14}" y="${y + 29}" font-size="18" font-weight="${i < 3 ? 700 : 500}" fill="${ink}">${esc(r.name.length > 26 ? r.name.slice(0, 25) + "…" : r.name)}</text>`);
    r.cells.slice(0, n).forEach((c, k) => out.push(`<text x="${colX.race + k * raceW + raceW / 2}" y="${y + 29}" font-size="16" fill="${c.dropped ? "#8da0ae" : ink}" ${c.dropped ? 'font-style="italic"' : ""} text-anchor="middle">${esc(c.text)}</text>`));
    out.push(`<text x="${colX.net + netW / 2}" y="${y + 29}" font-size="19" font-weight="700" fill="${ink}" text-anchor="middle">${esc(r.net)}</text>`);
  });
  if (data.rows.length > shown.length) out.push(`<text x="${x0}" y="${ty + rowH * (shown.length + 1) + 22}" font-size="14" fill="#4b6577">+ ${data.rows.length - shown.length} more</text>`);
  const fy = H - 24;
  out.push(`<rect y="${H - foot}" width="${W}" height="${foot}" fill="${NAVY}"/>`,
    `<text x="${pad}" y="${fy}" font-size="16" fill="#cfe3ee">${esc(info.website.replace(/^https?:\/\//, ""))}</text>`,
    `<text x="${W - pad}" y="${fy}" font-size="16" fill="${TEAL}" text-anchor="end">${data.rows.length} boat${data.rows.length === 1 ? "" : "s"}${n ? ` • ${data.races} race${data.races === 1 ? "" : "s"}` : ""}${data.races && n < data.races ? " (first " + n + " shown)" : ""}</text>`, "</svg>");
  return out.join("");
}

/** An event notice graphic, 1200 x 630. bg = { mime, data: Buffer } or null. */
function noticeSvg({ title, date, weather, tagline, bg }, info) {
  const W = 1200, H = 630, wrap = (t, max) => { const out = []; let line = ""; for (const w of s(t).split(/\s+/)) { if ((line + " " + w).trim().length > max) { out.push(line); line = w; } else line = (line + " " + w).trim(); } if (line) out.push(line); return out; };
  const o = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${FONT}">`,
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0d3b5e"/><stop offset="1" stop-color="${NAVY}"/></linearGradient></defs>`,
    `<rect width="${W}" height="${H}" fill="url(#bg)"/>`];
  if (bg && bg.data) o.push(`<image href="data:${esc(bg.mime || "image/jpeg")};base64,${Buffer.from(bg.data).toString("base64")}" x="0" y="0" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice"/>`);
  o.push(`<rect width="${W}" height="${H}" fill="${NAVY}" fill-opacity="0.78"/>`,
    `<rect x="60" y="48" width="260" height="38" rx="19" fill="${TEAL}" fill-opacity="0.18" stroke="${TEAL}"/>`,
    `<text x="190" y="73" font-size="16" font-weight="700" letter-spacing="2" fill="${TEAL}" text-anchor="middle">UPCOMING REGATTA</text>`);
  wrap(title, 30).slice(0, 2).forEach((l, i) => o.push(`<text x="60" y="${150 + i * 64}" font-size="56" font-weight="700" fill="#ffffff">${esc(l)}</text>`));
  const ty = wrap(title, 30).slice(0, 2).length > 1 ? 232 : 190;
  o.push(`<text x="60" y="${ty + 14}" font-size="26" font-weight="600" fill="${TEAL}">${esc(longDate(date))}   |   ${esc(info.venue)}</text>`,
    `<rect x="60" y="${ty + 44}" width="1080" height="150" rx="14" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.35"/>`,
    `<text x="86" y="${ty + 82}" font-size="17" font-weight="700" letter-spacing="2" fill="#ffb347">WEATHER &amp; CONDITIONS OUTLOOK</text>`);
  wrap(weather || "Check the club channel for the morning wind update.", 72).slice(0, 3).forEach((l, i) => o.push(`<text x="86" y="${ty + 118 + i * 30}" font-size="23" fill="#ffffff">${esc(l)}</text>`));
  wrap(`“${s(tagline) || "Visitors and spectators welcome!"}”`, 80).slice(0, 2).forEach((l, i) => o.push(`<text x="60" y="${ty + 240 + i * 30}" font-size="22" font-style="italic" fill="#eaf6f6">${esc(l)}</text>`));
  o.push(`<rect y="${H - 58}" width="${W}" height="58" fill="#000000" fill-opacity="0.35"/>`,
    `<text x="60" y="${H - 22}" font-size="19" fill="#cfe3ee">${esc(info.name)}   —   ${esc(info.website.replace(/^https?:\/\//, ""))}</text></svg>`);
  return o.join("");
}

function toPng(svg) {
  const { Resvg } = require("@resvg/resvg-js");
  return Buffer.from(new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: "Segoe UI" }, fitTo: { mode: "original" } }).render().asPng());
}

/** The PNG for a queue row (or a preview request). row: { post_type, hex_key, spreadsheet_id, regatta_name, race_date, background_img_id, weather_snippet, tagline } */
async function renderForRow(ctx, row) {
  const info = clubInfo(ctx.config);
  if (s(row.post_type).toUpperCase() === "EVENT_NOTICE") {
    let bg = null;
    if (s(row.background_img_id) && ctx.drive) {
      try { const meta = await ctx.drive.get(row.background_img_id); bg = { mime: meta.mimeType, data: await ctx.drive.download(row.background_img_id) }; }
      catch (e) { console.warn("facebook background:", e.message); }
    }
    return toPng(noticeSvg({ title: row.regatta_name, date: s(row.race_date), weather: row.weather_snippet, tagline: row.tagline, bg: bg && /^image\//.test(bg.mime || "") ? bg : null }, info));
  }
  const ref = s(row.hex_key) || s(row.spreadsheet_id);
  const m = s(row.spreadsheet_id).match(/^series:([^:]+):(.*)$/i);   // an overall table (match racing final)
  return toPng(resultsSvg(m ? overallData(ctx.db, m[1], m[2]) : cardData(ctx.db, ref), info));
}

/* ---------- captions ---------- */
function resultsCaption(row, info) {
  const base = s(row.race_report) || `${s(row.regatta_name)}\nresults from races held on ${dmy(row.race_date)}`;
  return base;
}
function eventCaption({ name, date, start, finish, weather, tagline }, info) {
  return [`⛵ UPCOMING EVENT NOTICE — ${info.name}`, "", `🏆 ${name}`, `📅 Date: ${dmy(date)}`, `⏰ Time: ${start || "11:00 AM"} – ${finish || ""}`.replace(/ – $/, ""), `📍 Venue: ${info.venue}`, "",
    "🌤️ WEATHER & CONDITIONS OUTLOOK:", weather, "", `💬 ${tagline}`, "", "--------------------------------------------", "🔗 Club Links & Info:", `🌐 Website: ${info.website}`,
    ...(info.facebook ? [`📘 Facebook: ${info.facebook}`] : []), ...(info.whatsApp ? [`💬 WhatsApp: ${info.whatsApp}`] : []), `📧 Contact: ${info.email}`, "", "#SMMC #RadioSailing #ModelYachts"].join("\n");
}

/* ---------- Graph API ---------- */
async function postPhoto(ctx, png, caption) {
  const { fbPageId, fbPageToken } = ctx.config;
  if (!fbPageId || !fbPageToken) throw new Error("Facebook credentials missing (FB_PAGE_ID, FB_PAGE_ACCESS_TOKEN)");
  const form = new FormData();
  form.append("source", new Blob([png], { type: "image/png" }), "post.png");
  form.append("caption", caption || "");
  form.append("access_token", fbPageToken);
  const r = await (ctx.fetch || fetch)(`${ctx.config.fbGraphUrl || "https://graph.facebook.com/v19.0"}/${encodeURIComponent(fbPageId)}/photos`, { method: "POST", body: form, signal: AbortSignal.timeout(60000) });
  const text = await r.text(); let body = {}; try { body = JSON.parse(text); } catch (_) {}
  if (body.error) throw new Error(body.error.message || "Facebook error");
  if (!r.ok || !(body.post_id || body.id)) throw new Error(`Facebook HTTP ${r.status}: ${text.slice(0, 200)}`);
  return body.post_id || body.id;
}

/* ---------- queue ---------- */
const stamp = () => new Date().toISOString();

/** Posts the oldest PENDING row. Returns { done, id, status, postId?, error? }; { done: false } when nothing is waiting. */
async function processNext(ctx) {
  const db = ctx.db, row = db.prepare("SELECT * FROM post_queue WHERE upper(trim(status)) = 'PENDING' ORDER BY _id LIMIT 1").get();
  if (!row) return { done: false };
  db.prepare("UPDATE post_queue SET status = 'PROCESSING', started = ?, error = '' WHERE _id = ?").run(stamp(), row._id);
  try {
    const png = await renderForRow(ctx, row), info = clubInfo(ctx.config);
    const isNotice = s(row.post_type).toUpperCase() === "EVENT_NOTICE";
    const caption = isNotice ? (s(row.race_report) || `Upcoming Event: ${s(row.regatta_name)} on ${dmy(row.race_date)}`) : resultsCaption(row, info);
    const postId = await postPhoto(ctx, png, caption);
    db.prepare("UPDATE post_queue SET status = 'POSTED', post_id = ?, completed = ?, error = '' WHERE _id = ?").run(String(postId), stamp(), row._id);
    audit(ctx, "Posted to Facebook", `${s(row.regatta_name)} (${s(row.post_type) || "RESULTS"}), post ${postId}`, true);
    return { done: true, id: row._id, status: "POSTED", postId };
  } catch (e) {
    db.prepare("UPDATE post_queue SET status = 'FAILED', error = ? WHERE _id = ?").run(String(e.message || e).slice(0, 500), row._id);
    audit(ctx, "Facebook post failed", `${s(row.regatta_name)}: ${e.message}`, false);
    return { done: true, id: row._id, status: "FAILED", error: e.message };
  }
}
function audit(ctx, what, after, ok) {
  try { require("./access").audit(ctx.db, ctx.user || { email: "system (Facebook)" }, "facebook", "media", "Queue", "", what, "", after, ok ? "Success" : "Failed"); } catch (_) {}
}
async function processQueue(ctx, max = 10) {
  const out = [];
  for (let i = 0; i < max; i++) { const r = await processNext(ctx); if (!r.done) break; out.push(r); }
  return out;
}

/** Queue a results post for a stored round. Skips quietly when Facebook is not set up, social events that opted out, or when this event is already queued or posted. */
function enqueueResults(db, config, { eventId, regattaName, date, report, social = false, postFacebook = true }) {
  try {
    if (!configured(config) || (social && !postFacebook)) return null;
    const key = s(eventId);
    if (!key || db.prepare("SELECT 1 FROM post_queue WHERE trim(hex_key) = ? AND upper(coalesce(post_type,'RESULTS')) = 'RESULTS' AND upper(trim(status)) <> 'FAILED'").get(key)) return null;
    return db.prepare(`INSERT INTO post_queue (status, post_type, hex_key, spreadsheet_id, sheet_id, spreadsheet_name, sheet_name, regatta_name, race_date, background_img_id, weather_snippet, tagline, race_report, created, started, post_id, completed, error)
      VALUES ('PENDING','RESULTS',?,?,?,?,?,?,?,'','','',?,?,'','','','')`).run(key, key, "", regattaName, "Results", regattaName, s(date).slice(0, 10), s(report), stamp()).lastInsertRowid;
  } catch (e) { console.warn("facebook enqueue:", e.message); return null; }
}

/* ---------- weather snippet and event notices ---------- */
const WMO = { 0: "Clear sky", 1: "Mainly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Fog", 51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
  71: "Light snow", 73: "Snow", 75: "Heavy snow", 80: "Light showers", 81: "Showers", 82: "Heavy showers", 95: "Thunderstorms", 96: "Thunderstorms with hail", 99: "Thunderstorms with hail" };
const compass = d => d == null ? "" : ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][Math.round(Number(d) / 22.5) % 16];
const beaufort = kn => kn < 1 ? "Calm" : kn < 4 ? "Light air" : kn < 7 ? "Light breeze" : kn < 11 ? "Gentle breeze" : kn < 17 ? "Moderate breeze" : kn < 22 ? "Fresh breeze" : kn < 28 ? "Strong breeze" : "Near gale or stronger";
/** One line from the stored 7-day forecast (weather_daily_forecast), wind in knots as stored. */
function weatherSnippet(db, ymd) {
  let f; try { f = db.prepare('SELECT * FROM weather_daily_forecast WHERE "date" = ?').get(ymd); } catch (_) {}
  if (!f) return "Forecast: wind and weather to be confirmed. See the club channel on race morning.";
  const kn = Math.round(Number(f.wind_speed_10m_mean ?? f.wind_speed_10m_max ?? 0));
  return `${WMO[f.weather_code] || "Weather"} | Temp: ${Math.round(f.temperature_2m_min)}°C – ${Math.round(f.temperature_2m_max)}°C | Wind: ${kn} kn ${compass(f.winddirection_10m_dominant)} (${beaufort(kn)}) | Rain: ${Number(f.precipitation_sum || 0).toFixed(1)} mm`.replace("  ", " ");
}
/** The Saturday and Sunday of the coming weekend, from `ymd` (a Wednesday normally). */
const upcomingWeekend = ymd => { const out = []; for (let i = 1; i <= 7; i++) { const d = addDays(ymd, i), dow = new Date(d + "T00:00:00Z").getUTCDay(); if (dow === 6 || dow === 0) out.push(d); } return out; };

async function defaultBackground(ctx, className) {
  const folder = ctx.config.eventBgFolderId;
  if (!folder || !ctx.drive) return "";
  try {
    const files = (await ctx.drive.list(folder, { mime: "image/" })), n = x => s(x.name).toLowerCase(), c = s(className).toLowerCase();
    return (files.find(f => c && n(f).includes(c)) || files.find(f => /default|generic/.test(n(f))) || {}).id || "";
  } catch (_) { return ""; }
}

/** Wednesday job: DRAFT notices for the weekend's competition events that have none yet. Returns how many were created. */
async function createWeekendNotices(ctx, ymd) {
  const db = ctx.db, info = clubInfo(ctx.config), days = upcomingWeekend(ymd);
  if (!days.length) return 0;
  const events = db.prepare(`SELECT * FROM events WHERE substr(date,1,10) IN (${days.map(() => "?").join(",")}) AND lower(trim(event_type)) = 'competition' AND lower(trim(coalesce(results,''))) NOT IN ('cancelled','abandoned') ORDER BY date, start`).all(...days);
  let made = 0;
  for (const ev of events) {
    const key = s(ev.hex_key); if (!key || db.prepare("SELECT 1 FROM post_queue WHERE trim(hex_key) = ? AND post_type = 'EVENT_NOTICE'").get(key)) continue;
    const date = s(ev.date).slice(0, 10), name = s(ev.event_name) || s(ev.event) || `${s(ev.class)} ${s(ev.regatta_type)}`.trim(), weather = weatherSnippet(db, date);
    const tagline = "Spectators & new skippers are always welcome! Come down and see radio-controlled racing up close.";
    db.prepare(`INSERT INTO post_queue (status, post_type, hex_key, spreadsheet_id, sheet_id, spreadsheet_name, sheet_name, regatta_name, race_date, background_img_id, weather_snippet, tagline, race_report, created, started, post_id, completed, error)
      VALUES ('DRAFT','EVENT_NOTICE',?,'','',?,?,?,?,?,?,?,?,?,'','','','')`).run(key, name, s(ev.class), s(ev.regatta_type) || name, date, await defaultBackground(ctx, ev.class), weather, tagline,
      eventCaption({ name, date, start: s(ev.start), finish: s(ev.finish), weather, tagline }, info), stamp());
    made++;
  }
  if (made && ctx.mail && ctx.config.secretaryEmail) {
    try { await ctx.mail(ctx.config.secretaryEmail, `Facebook event notices drafted (${made})`, `${made} event notice draft(s) are in the media queue. Open Media Management to edit them; any still in DRAFT are approved automatically on Thursday at 08:00.`); } catch (_) {}
  }
  return made;
}
const approveNotices = db => db.prepare("UPDATE post_queue SET status = 'PENDING' WHERE upper(trim(status)) = 'DRAFT' AND post_type = 'EVENT_NOTICE'").run().changes;

/** Moves POSTED rows completed more than 30 days ago to post_queue_archive. */
function archiveOld(db, now = new Date()) {
  const cut = new Date(now.getTime() - 30 * 86400000).toISOString();
  return db.transaction(() => {
    const rows = db.prepare("SELECT * FROM post_queue WHERE upper(trim(status)) = 'POSTED' AND completed <> '' AND completed < ?").all(cut);
    if (!rows.length) return 0;
    const cols = Object.keys(rows[0]), ins = db.prepare(`INSERT INTO post_queue_archive (${cols.map(c => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`);
    for (const r of rows) { ins.run(...cols.map(c => r[c])); db.prepare("DELETE FROM post_queue WHERE _id = ?").run(r._id); }
    return rows.length;
  })();
}

/** Asks Facebook whether the page token still works; emails the secretary if not. Returns { ok, error? }. */
async function checkToken(ctx) {
  if (!ctx.config.fbPageToken) return { ok: false, error: "FB_PAGE_ACCESS_TOKEN is not set" };
  const r = await (ctx.fetch || fetch)(`${ctx.config.fbGraphUrl || "https://graph.facebook.com/v19.0"}/me?access_token=${encodeURIComponent(ctx.config.fbPageToken)}`);
  let body = {}; try { body = JSON.parse(await r.text()); } catch (_) {}
  if (body.error) {
    if (ctx.mail && ctx.config.secretaryEmail) { try { await ctx.mail(ctx.config.secretaryEmail, "ACTION REQUIRED: SMMC Facebook token expired", `The Facebook page token has expired or is invalid.\n\nFacebook says: ${body.error.message}\n\nCreate a new long-lived page token and put it in FB_PAGE_ACCESS_TOKEN in .env, then restart.`); } catch (_) {} }
    return { ok: false, error: body.error.message };
  }
  return { ok: true };
}

/* ---------- background jobs ---------- */
const getSetting = (db, k) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(k) || {}).value;
const putSetting = (db, k, v) => db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);

/** One scheduler pass (every few minutes): post what is waiting; at 08:00 local draft (Wed) or approve (Thu) notices and check the token; at 02:00 archive. Each daily step runs once a day. */
async function tick(ctx, now = new Date()) {
  const out = {}, lp = localParts(ctx.config.weatherTz || "Australia/Sydney", now), once = k => { const key = `fb.${k}`; if (getSetting(ctx.db, key) === lp.date) return false; putSetting(ctx.db, key, lp.date); return true; };
  out.posted = (await processQueue(ctx, 3)).length;
  if (lp.hour >= 8 && lp.dow === 3 && once("draft")) out.drafted = await createWeekendNotices(ctx, lp.date);
  if (lp.hour >= 8 && lp.dow === 4 && once("approve")) out.approved = approveNotices(ctx.db);
  if (lp.hour >= 8 && once("token")) out.token = await checkToken(ctx);
  if (lp.hour >= 2 && once("archive")) out.archived = archiveOld(ctx.db, now);
  return out;
}

function startFacebookJobs({ db, config, mail, fetch: f = fetch, drive, intervalMs = 300000 }) {
  if (!config.fbJobs) return () => {};
  const ctx = { db, config, mail, fetch: f, drive: drive || require("./drive").drive, user: { email: "system (Facebook)", role: "admin" } };
  const run = () => tick(ctx).catch(e => console.warn("facebook tick:", e.message));
  const id = setInterval(run, intervalMs); id.unref(); run();
  return () => clearInterval(id);
}

module.exports = { clubInfo, configured, storedRound, cardData, overallData, resultsSvg, noticeSvg, toPng, renderForRow, resultsCaption, eventCaption, postPhoto, processNext, processQueue,
  enqueueResults, weatherSnippet, upcomingWeekend, createWeekendNotices, approveNotices, archiveOld, checkToken, tick, startFacebookJobs };
