require("dotenv").config();

module.exports = {
  port: Number(process.env.PORT || 3000),
  dbPath: process.env.DB_PATH || "./data/smmc.db",
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean),
  appsScriptUrl: process.env.APPS_SCRIPT_GATEWAY_URL || "",
  tokenSecret: process.env.TOKEN_SECRET || "",
  loginUrl: process.env.LOGIN_URL || "",           // where password-setup links point; default http://localhost:PORT/Home/login.html
  embedOrigins: (process.env.EMBED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean),   // sites allowed to put /results pages in an iframe
  standalone: process.env.STANDALONE === "1",   // 1 = never forward to Apps Script; every built handler is on
  internalKey: process.env.INTERNAL_KEY || "",
  electionJobs: process.env.ELECTION_JOBS === "1",   // 1 = this process runs the hourly election tick (closes nominations and voting, sends reminders)
  weatherJobs: process.env.WEATHER_JOBS === "1",   // 1 = this process loads weather data on a schedule (Open-Meteo, no key)
  weatherLat: Number(process.env.WEATHER_LAT || -33.7312),
  weatherLon: Number(process.env.WEATHER_LON || 150.9629),
  weatherTz: process.env.WEATHER_TZ || "Australia/Sydney",
  weatherDailyHour: Number(process.env.WEATHER_DAILY_HOUR || 5),     // daily forecast + current, local hour
  weatherActualHour: Number(process.env.WEATHER_ACTUAL_HOUR || 21), // observed hours, after the race windows
  msrApiKey: process.env.MSR_API_KEY || "",           // mySailingResults (ARYA) club API key
  msrBaseUrl: process.env.MSR_BASE_URL || "https://mysailingresults.com/api/v1",
  msrClubId: Number(process.env.MSR_CLUB_ID || 54),
  gcalShareWith: process.env.GCAL_SHARE_WITH || "",   // optional: email given writer access to calendars the service account creates
  msrLocation: process.env.MSR_LOCATION || "",         // optional venue text sent with each event
  fbPageId: process.env.FB_PAGE_ID || "",                       // Facebook page id
  fbPageToken: process.env.FB_PAGE_ACCESS_TOKEN || "",          // long-lived page access token (never sent to the browser)
  fbGraphUrl: process.env.FB_GRAPH_URL || "https://graph.facebook.com/v19.0",
  fbJobs: process.env.FB_JOBS === "1",                          // 1 = this process posts the queue every 5 minutes, drafts notices Wed 08:00, approves Thu 08:00
  eventBgFolderId: process.env.EVENT_BG_FOLDER_ID || "",        // Google Drive folder of event notice backgrounds
  secretaryEmail: process.env.SECRETARY_EMAIL || "",            // receives Facebook draft and token alerts
  club: { name: process.env.CLUB_NAME || "", venue: process.env.CLUB_VENUE || process.env.MSR_LOCATION || "", website: process.env.CLUB_WEBSITE || "",
    facebook: process.env.CLUB_FACEBOOK || "", whatsApp: process.env.CLUB_WHATSAPP || "", email: process.env.CLUB_EMAIL || "" },
  publicUrl: String(process.env.PUBLIC_URL || "").replace(/\/+$/, ""),   // address of this server as recipients reach it (open-tracking pixel); blank = no pixel
  emailAttachFolderId: process.env.EMAIL_ATTACH_FOLDER_ID || "",   // Drive folder for email attachments kept for drafts and scheduled sends
  emailJobs: process.env.EMAIL_JOBS !== "0",                       // 0 = this process does not send scheduled emails
  notesExportFolderId: process.env.NOTES_EXPORT_FOLDER_ID || "",   // Drive folder for notes exported to Google Sheets (blank = the account's own Drive)
  docsFolderId: process.env.DOCS_FOLDER_ID || "1h-nPRC_EH2G-SG8PqDWU0WXfTTpO4feM",   // Drive folder that holds the club documents (Document Management)
  avgJobs: process.env.AVG_JOBS !== "0",                       // 0 = this process does not decide pending average score requests (every 6 hours)
  // Club management (membership fees and renewal; each can also be set as a row in the settings table, key club.<name>)
  financialYearEnd: process.env.FINANCIAL_YEAR_END || "",   // yyyy-mm-dd: paid members are extended to this date
  joiningFee: Number(process.env.JOINING_FEE || 0),
  annualFee: Number(process.env.ANNUAL_FEE || 0),
  nswryaFee: Number(process.env.NSWRYA_FEE || 0),           // added to the annual fee for Full members
  renewByDate: process.env.RENEW_BY_DATE || "",             // yyyy-mm-dd
  gracePeriodDays: Number(process.env.GRACE_PERIOD_DAYS || 0),
  bankDetails: process.env.BANK_DETAILS || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",           // Club management "query" (member search in plain English)
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  applicationJobs: process.env.APPLICATION_JOBS !== "0",   // 0 = this process does not send application reminders or expire applications (hourly)
  // Email reply checking (IMAP)
  imapHost: process.env.IMAP_HOST || "", imapPort: Number(process.env.IMAP_PORT || 993), imapUser: process.env.IMAP_USER || process.env.SMTP_USER || "",
  imapPass: process.env.IMAP_PASS || process.env.SMTP_PASS || "", imapFolder: process.env.IMAP_FOLDER || "INBOX",
  mailDomain: String(process.env.MAIL_FROM || process.env.SMTP_USER || "").replace(/^.*@/, "").replace(/[^A-Za-z0-9.-].*$/, "") || "smmc.local",   // domain of the Message-ID on sent mail
  imapJobs: process.env.IMAP_JOBS === "1",
  lateJobs: process.env.LATE_JOBS === "1", lateAfterDays: Number(process.env.LATE_AFTER_DAYS || 2), lateEveryDays: Number(process.env.LATE_EVERY_DAYS || 2),
  lateFromDate: process.env.LATE_FROM_DATE || "", lateHour: Number(process.env.LATE_HOUR || 8),                      // late results reminders (daily)
  ryaFeedUrl: process.env.RYA_FEED_URL || "", ryaFeedKey: process.env.RYA_FEED_KEY || "",   // RYA Portal Feed; the key is made in Portal > Data and keys
  ryaJobs: process.env.RYA_JOBS === "1", ryaHour: Number(process.env.RYA_HOUR || 6),         // 1 = this process sends member changes daily
  webQueryJobs: process.env.WEBQUERY_JOBS === "1", webQueryFrom: process.env.WEBQUERY_FROM || "no-reply@weebly.com",
  webQuerySubject: process.env.WEBQUERY_SUBJECT || "New Form Entry: Contact Form", webQueryHour: Number(process.env.WEBQUERY_HOUR || 18),   // website contact form forwarding (daily)
};
