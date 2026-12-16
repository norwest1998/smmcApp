// Google Calendar via the service account (GOOGLE_APPLICATION_CREDENTIALS). Not tested against real Google from the sandbox.
const { GoogleAuth } = require("google-auth-library");
const BASE = "https://www.googleapis.com/calendar/v3";
let auth;

async function req(method, path, body) {
  auth = auth || new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/calendar"] });
  const client = await auth.getClient();
  const { data } = await client.request({ url: BASE + path, method, data: body });
  return data;
}

/** Finds the calendar by name (as the service account sees it) or creates it. */
async function findOrCreateCalendar(name, { tz, shareWith } = {}) {
  let token = "";
  do {
    const r = await req("GET", "/users/me/calendarList?maxResults=250" + (token ? "&pageToken=" + token : ""));
    const hit = (r.items || []).find(c => c.summary === name);
    if (hit) return hit.id;
    token = r.nextPageToken || "";
  } while (token);
  const cal = await req("POST", "/calendars", { summary: name, timeZone: tz });
  if (shareWith) await req("POST", `/calendars/${encodeURIComponent(cal.id)}/acl`, { role: "writer", scope: { type: "user", value: shareWith } });
  return cal.id;
}

const insertEvent = (calId, event) => req("POST", `/calendars/${encodeURIComponent(calId)}/events`, event);
module.exports = { findOrCreateCalendar, insertEvent };
