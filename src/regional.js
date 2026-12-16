// Regional conflicts: scrape radiosailing.org.au events/results and find events within 3 days of a club event.
// Port of "Regional Conflicts.js" (Annual Calendar Automation). Pure functions; dates are ISO yyyy-mm-dd strings.
const BASE = "https://radiosailing.org.au";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const STATES = ["NSW", "VIC", "QLD", "SA", "WA", "TAS", "NT", "ACT"];
const SKIP_URL = /(#|mailto:|tel:|\.pdf|\.jpg|\.png|\.css|\.js|\/news|\/about|\/contact|\/resources|\/login)/i;
const SKIP_TEXT = /^(Home|News|Events|Results|Sailing Services|Members|Login|Resources|Clubs|Association|About|Constitution|Contacts|Contact Us|Subscribe|Read More|View All|Back|Next)$/i;
const EVENTISH = /(Championship|Regatta|Cup|Trophy|GP|Ranking|State|National|Event)/i;

const iso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const stripHtml = h => h.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

function parseEventDate(text, defaultYear = new Date().getFullYear()) {
  let m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s*(?:-|–|to|and)?\s*(?:\d{1,2}(?:st|nd|rd|th)?)?\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{4})?\b/i);
  if (m) return iso(m[3] ? +m[3] : defaultYear, MONTHS.indexOf(m[2].toLowerCase()), +m[1]);
  m = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s*(\d{1,2})(?:st|nd|rd|th)?\s*,?\s*(\d{4})?\b/i);
  if (m) return iso(m[3] ? +m[3] : defaultYear, MONTHS.indexOf(m[1].toLowerCase()), +m[2]);
  return null;
}

function extractClass(text) {
  const u = text.toUpperCase();
  if (u.includes("DF95") || u.includes("DRAGONFLITE")) return "DF95";
  if (u.includes("DF65") || u.includes("DRAGONFORCE")) return "DF65";
  if (u.includes("IOM") || u.includes("ONE METRE")) return "IOM";
  if (u.includes("10R") || u.includes("TEN RATER")) return "10R";
  if (u.includes("MARBLEHEAD") || u.includes(" RM")) return "Marblehead";
  if (u.includes("A CLASS") || u.includes("A-CLASS")) return "A Class";
  if (u.includes("RC LASER") || u.includes("LASER")) return "RC Laser";
  if (u.includes("SOLING")) return "Soling";
  return null;
}

const extractState = t => STATES.find(s => new RegExp(`\\b${s}\\b`, "i").test(t)) || "";
const extractEventId = url => { const m = (url || "").match(/\/(?:events|results)\/(\d+)/i) || (url || "").match(/\/(\d+)\/?$/); return m ? m[1] : ""; };
function extractNameFromContext(t) {
  const m = t.match(/\b(20\d{2}\s+[A-Za-z0-9\s]+?(?:Championship|Regatta|Cup|Trophy|Series|Shootout|Ranking|GP|State|National))\b/i);
  return m ? m[1].trim() : null;
}

/** Parses an events or results page into [{ name, url, class, state, date }]. */
function parseEvents(html, defaultYear) {
  const clean = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "");
  const re = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const out = [], seen = new Set();
  let a;
  while ((a = re.exec(clean))) {
    let url = a[1].trim();
    const linkText = stripHtml(a[2]);
    if (SKIP_URL.test(url) || SKIP_TEXT.test(linkText)) continue;
    url = url.startsWith("/") ? BASE + url : url.startsWith("http") ? url : BASE + "/" + url.replace(/^\.?\//, "");
    if (seen.has(url)) continue;
    const ctx = stripHtml(clean.slice(Math.max(0, a.index - 150), Math.min(clean.length, a.index + a[0].length + 150)));
    const date = parseEventDate(ctx, defaultYear);
    if (!date) continue;
    let cls = extractClass(linkText) || extractClass(ctx);
    if (!cls) { if (!EVENTISH.test(linkText) && !EVENTISH.test(ctx)) continue; cls = "General"; }
    let name = linkText;
    if (name.length < 8 || /^(view|more info|results|enter|click)/i.test(name))
      name = extractNameFromContext(ctx) || ctx.slice(0, 45).trim() + "...";
    name = name.replace(/^EVENT CANCELLED\s*/i, "");
    out.push({ name, url, class: cls, state: extractState(ctx), date });
    seen.add(url);
  }
  return out;
}

const shift = (isoDate, days) => { const d = new Date(isoDate + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** Regional events within ±3 days of isoDate whose class matches (a 'General' club event matches every class). */
function findConflicts(isoDate, cls, regional) {
  const lo = shift(isoDate, -3), hi = shift(isoDate, 3), c = String(cls).toLowerCase();
  return regional.filter(e => e.date && e.date >= lo && e.date <= hi && (c === "general" || c === String(e.class).toLowerCase()))
    .map(e => ({ name: e.name, url: e.url }));
}

/**
 * Groups club events by date; the first row of each date gets the unique conflicts, the rest are cleared.
 * rows: [{ id, date, class }] -> [{ id, conflicts: 'name\nname' | '', confRegId: 'id\nid' | '' }]
 */
function assignConflicts(rows, regional) {
  const groups = new Map();
  for (const r of rows) {
    if (!r.date || !r.class || !/^\d{4}-\d{2}-\d{2}/.test(r.date)) continue;
    const k = r.date.slice(0, 10);
    (groups.get(k) || groups.set(k, []).get(k)).push(r);
  }
  const updates = [];
  let datesWithConflicts = 0, totalConflictsFound = 0;
  for (const [date, group] of groups) {
    const uniq = new Map();
    group.forEach(r => findConflicts(date, r.class, regional).forEach(c => uniq.has(c.url) || uniq.set(c.url, c)));
    const list = [...uniq.values()];
    if (list.length) { datesWithConflicts++; totalConflictsFound += list.length; }
    group.forEach((r, i) => updates.push(i === 0 && list.length
      ? { id: r.id, conflicts: list.map(c => c.name).join("\n"), confRegId: list.map(c => extractEventId(c.url)).join("\n") }
      : { id: r.id, conflicts: "", confRegId: "" }));
  }
  return { updates, datesWithConflicts, totalConflictsFound };
}

module.exports = { parseEvents, parseEventDate, extractClass, extractEventId, findConflicts, assignConflicts };
