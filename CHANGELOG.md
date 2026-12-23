# smmcApp changelog
Current version: see `version` in package.json, or `/healthz`. Apply a zip, restart Express, check `/healthz`.

## 1.2.0
- Boats go to the RYA Portal after the members: the active boats of current members, with class, sail number, hull number, model, colour and owner. `npm run send-members` and the daily job (RYA_JOBS=1) now cover both. The key also needs Boats.
- Each boat's registration, owner status and sail number come back into rya_boats (migration 028).

## 1.1.0
- Members go to the RYA Portal (RYA_FEED_URL, RYA_FEED_KEY; RYA_JOBS=1 sends changes daily from RYA_HOUR, default 6). Only active Full and Affiliate members of the running season are sent, with name, contact details, membership type and paid status. Emergency contacts are never sent. `npm run send-members` shows what would go; `-- --send` sends it.
- The State's decision, ARYA number and note come back into rya_members (migration 027). Ending more than a quarter of the members at once needs `--allow-many`.

## 1.0.0
- Free hosting: the app and database run on the laptop, reached through Tailscale Funnel; web pages are published to GitHub Pages; scripts/backup.js backs up to Google Drive.
- Club website embeds read the database: latest and live results, weekend events, 7 day forecast and noticeboard.
- Public request list no longer includes member email addresses.
- Fixed: the embedded series results frame kept growing; it now fits the table.

## 0.30.0
- Late results reminders (LATE_JOBS=1): each day from LATE_HOUR (Sydney, default 8) the class coordinator is emailed about an event still Not Started LATE_AFTER_DAYS (2) or more days after its date (rescheduled date if set), again every LATE_EVERY_DAYS (2) days until results are processed. The Race Coordinator and President are copied; uses the Late Submission template. Admin action runLateResults (dryRun lists without sending).
- Website contact form forwarding (WEBQUERY_JOBS=1, needs IMAP_HOST): each day from WEBQUERY_HOUR (Sydney, default 18) the mailbox is read for the website's form emails (WEBQUERY_FROM, WEBQUERY_SUBJECT) and each is forwarded once to every committee email address, with the visitor as Reply-To. Admin action runWebQueries. Migration 026 adds web_queries; new dependency mailparser.

## 0.29.0
- Match racing publish: the Publish page no longer shows a dead Open results link; it shows the top three places instead.

## 0.28.0
- Email reply checking over IMAP: every send carries a Message-ID made from its tracking key; checkReplies (button, and every 30 minutes with IMAP_JOBS=1) marks recipients Responded with days and time taken. New dependency imapflow; settings IMAP_HOST, IMAP_PORT, IMAP_USER, IMAP_PASS, IMAP_FOLDER, IMAP_JOBS.

## 0.27.0
- Membership applications: public form at /apply, nominator/seconder confirmation, committee voting with deliberation revote, approval and rejection emails, decline and replacement, Treasurer payment confirmation that adds the member and a viewer login, hourly reminders and expiry.
- New gateway actions processApplication, applicationDetails, runApplicationJobs; committee details at /apply?token=<signed link>. Migration 025 adds the approval email template TMMEMBERAPPROVED.

## 0.26.0
- Club management: markPaid, updatePaidBatch, sendUpdateRequest, requestAllUpdates, sendRenewals, updateMember, query (Gemini member search), resetMemberships (forward target clubManagement).
- Public member update page at /member-update?id=<code> (the old Index.html, served by Express, with its calls sent to /member-update/api).
- New settings: FINANCIAL_YEAR_END, ANNUAL_FEE, NSWRYA_FEE, RENEW_BY_DATE, GRACE_PERIOD_DAYS, BANK_DETAILS, GEMINI_API_KEY, GEMINI_MODEL.

## 0.25.0
- Match racing publish is built (`publishMatches`): the stored matches are re-scored with the scoring engine and published as final places (`match_results`, migration 024), series points on each entry, and on a final publish the series winner and runner-up, the series' past events marked Processed, and one Facebook post of the final table (once per series and season). Publishing again replaces, never doubles.
- The overall results card on Facebook now draws a fleet series' standings with each skipper's scores and dropped rounds, and a match series' final places. The Publish page's Open results link points at a Google Sheet that smmcApp no longer makes, so that one link does not work.

## 0.24.0
- Series registration is built (`seriesOverview`, `registerSeries`, `withdrawSeries`): a member sees only their own eligible boats and entries, enters (handicap frozen at entry, one boat per member in member-type series, no duplicates), and can withdraw their own entry. Registration closes at the end of the day of race N (reg close after race), or when the series is Closed or Cancelled.

## 0.23.0
- Average score requests (`appendAvgScrReq`) are built: a member's request is stored with the email on file (5 an hour per member, 100 an hour in all; formulas neutralised). Every 6 hours (AVG_JOBS=0 turns it off) pending requests are checked against the published mySailingResults results of the other event: listed (first initial, surname and sail number) = Approved, not listed = Rejected with a reason, and the member is emailed from templates TMASRA001 and TMASRD001 (added by migration 023; edit them on Email Management). `processAvgRequests` (admin, dryRun optional) runs the check on demand.

## 0.22.0
- Document Management back-end built on Google Drive (DOCS_FOLDER_ID): `syncDocs` (new Drive files become Draft rows with a first version, renamed auto-synced rows follow Drive, files gone from Drive are flagged Missing), `listChildren`, `listRecursive`, `fileMeta`, `archiveFile` (moves into Archive), `updateFile`, uploads (`uploadNew` with folder documents) and the Open for Review email to the committee. Everything is limited to the documents folder tree.

## 0.21.0
- `aryaResults` public results feed is proxied by the server (mySailingResults results for an event id), so pages are not blocked by CORS.

## 0.20.0
- Notes page back-end built: Drive file search (`drivesearch`), Export to Google Sheet (`exportNoteSheet`: one sheet with the note, then its actions; folder from the page or NOTES_EXPORT_FOLDER_ID) and the Action assigned emails (`sendActionEmails`, one per person). Note, action and topic rows were already stored in smmcApp.
- Drive search can now search by name across the account (`search` in src/drive.js) and uploads can convert to a Google file.

## 0.19.0
- Email management is built (the page's Email Gateway and Email Templates calls now work in smmcApp). Send now sends one tracked email per recipient over SMTP (CC and BCC on the first), with attachments: uploads, Drive files (Google files as PDF) and Notes (as HTML files); over 20 MB is refused before anything is sent.
- Scheduled sends are kept as Drafts and sent by the server when due (checked every minute; EMAIL_JOBS=0 turns it off). A failed one stays in Drafts as Failed with the reason; cancelling marks its Tracking rows Cancelled. Sent, Tracking and the Dashboard are updated.
- Opens are counted by a tracking pixel at /e/open (needs PUBLIC_URL in .env). Templates and signatures are stored in smmcApp. svcSend lets other server code send tracked mail with the internal key.
- Migration 022 adds the campaign columns the page writes (reply expected, subject, template, attachments, sent by, CC, BCC, resend of) and the Sent Body header. New .env: PUBLIC_URL, SENDER_NAME, EMAIL_ATTACH_FOLDER_ID, EMAIL_JOBS.
- Not built: checkReplies (reading replies needs IMAP); update a recipient's status on the Tracking tab instead.

## 0.18.0
- Facebook posting is built. Results posts are queued when a round is stored (once per event; a social event only if Also post results to Facebook is ticked) and drawn on the server as a results card (PNG), then posted to the page with the Graph API. The queue is the media Queue sheet: PENDING, PROCESSING, POSTED or FAILED; Media Management's Fix and re-queue call `processFacebookQueue`. Preview uses `previewFacebookImage`.
- Event notices: with `FB_JOBS=1` the server drafts a notice for each competition event of the coming weekend on Wednesday 08:00 (Sydney time) with the forecast from the stored weather data, approves remaining drafts on Thursday 08:00, posts the queue every 5 minutes, checks the page token daily (emails SECRETARY_EMAIL if it has expired) and archives posts older than 30 days into `post_queue_archive` (migration 021).
- Backgrounds for notices are pictures in the Drive folder `EVENT_BG_FOLDER_ID` (`listBackgroundImages`, `uploadNoticeBackground`). New file src/drive.js is the Google Drive client (service account) that the documents work also uses.
- New .env settings: FB_PAGE_ID, FB_PAGE_ACCESS_TOKEN, FB_JOBS, EVENT_BG_FOLDER_ID, optional CLUB_NAME, CLUB_VENUE, CLUB_WEBSITE, CLUB_FACEBOOK, CLUB_WHATSAPP, CLUB_EMAIL. New dependency @resvg/resvg-js (draws the images); run `npm install` then `npm run migrate` and restart.

## 0.17.0
- Public live results. New `GET /live` (no sign-in) lists events whose Results value is In Progress with the capture page's spectator snapshot (title, races, per-race scores, net, next handicaps); `?event=<hexKey>` for one. An event left In Progress is dropped after 12 hours without a capture save (or if it has no draft and is not today's).
- Hero "Live Results" button on the Home page now checks `/live` (no sign-in needed) every minute, so visitors see it while a race is in progress. `sync-home` applies this patch to index.html (`scripts/live-check.js`).
- liveResults.html rewritten: it called a `LiveResults` object that did not exist. It now polls `/live` every 15 seconds and shows the race table. Kept across sync-home in `scripts/home-overrides`.

## 0.16.0
- ARYA tester has a mode switch, Events or Results. In Results mode the table shows each event's Results value and **Results on ARYA** (Uploaded with time, Failed, Unknown - check ARYA, Skipped, Not uploaded, or no round), the event window shows only the results payload and Send, and **Upload Results** sends every selected event's results to ARYA one by one (Select All included). Events with no stored round or no ARYA Event ID are skipped and listed; results already uploaded are skipped unless "Also resend" is ticked.
- New table `arya_results` (migration 020) holds the upload status per event, so it also works for rounds imported from the old Sheets. New admin action `aryaResultsStatus`.

## 0.15.4
- Tester: "imported round, no submission" is shown as a Note, not as a Last error.

## 0.15.3
- Results upload and the tester also work for a round that has no submission row (rounds imported from the old Sheets). The outcome is then recorded in the audit log only. The error for an event with no stored round now says why.

## 0.15.2
- ARYA event tester (`/tools/testEvents.html`): the event window has a Results panel. Load results payload shows what would be sent for the event's stored round (editable JSON), Send results to ARYA sends it (event_id is always the event's own ARYA Event ID) and shows ARYA's reply and the last upload status. New admin action `aryaPreviewResults`; `aryaPushResults` now takes `hexKey` and an edited `payload`.

## 0.15.1
- The results upload to ARYA never runs from the test runner (so a real key in .env cannot trigger it), and is skipped quietly if the database is already closed. Tests added for the upload payload.

## 0.15.0
- Results upload to ARYA (mySailingResults, `results-upload.php`). Once a round is fully stored (scores, handicaps, totals, submission marked processed, calendar marked, audited) the results are sent in the background. A failure never undoes the round.
- Sent once, no automatic retry (every successful upload creates an import record). Outcome is on the submission: `arya_status` pending / sent / failed / unknown (timeout or 5xx: check the event's import history before resending) / skipped (reason in `arya_error`: no API key, social, or the event has no ARYA Event ID). Migration 019.
- Club Racing (HCP) events (ARYA event type 5) are sent with `scoring_system: single_fleet_handicap`. Races a boat did not sail are sent as DNC at the DNC points value. Each upload replaces the event's results on ARYA, so a corrected round is simply sent again.
- New admin action `aryaPushResults { submissionId, force }` re-sends a stored round (force needed if already sent). Optional `MSR_RESULTS_URL` in .env.

## 0.14.1
- Fixed: handicap tracking was only recognised when the Series column HandicapTracking said "Series". The column holds Yes/No, so tracked series were treated as untracked (no series handicap, no `hcap_*` values). Yes, True and Series now all count; the series also needs a handicap race spec in its format.

## 0.14.0
- Results are stored at two levels. Round (`series_scores`): `round_position`, `net_points`, `cumulative_points`, `placing_delta` and, for handicap-tracked series, `hcap_start`, `hcap_adjust`, `hcap_end` (round handicap movement). Overall (`series_entries`): `series_points` (net), `gross_points`, `discard_points`, `overall_position`, `rounds_sailed`, `hcap_movement`, with `starting_handicap` and `current_handicap` as the overall handicap. Migration 018.
- Saving a round rebuilds these from every stored round of the series and season, so a corrected round never double-counts. `npm run rescore -- --apply` backfills existing rounds.
- `series_points` was never written before; `cumulative_points` was always 0. Both now filled. Series that are not handicap-tracked fill the overall columns only where a series_entries row exists.
- Migration 018 adds no unique index on series_entries (existing data may hold duplicates); the query to check is in the file.

## 0.13.1
- calendarManagement.html Scheduled Events, Calendar Synch column: a Google Calendar icon (hover = calendar name) when synced to a calendar, and the ARYA logo (hover = ARYA Event ID) when the event has an ARYA Event ID; both show if both apply, "Not Synced" if neither. Logo files are optional: put `google-calendar.png` and `arya-logo.png` in `public/tools/img/`; until then Google shows a plain calendar-tick icon and ARYA shows the Event ID as text.

## 0.13.0
- calendarManagement.html: the Add / Edit Event modal shows **ARYA Class** and **ARYA Event type** (descriptions, read-only, worked out from the Series) and the **ARYA Event ID**; the "ARYA..." button in that modal is gone (the row ARYA icon and menu entry remain).
- Add Event now sends each new competition event to ARYA from the page and waits for the reply; the ARYA Event ID is stored on the event and the list reloads with it. If ARYA fails the event is still added and the message says which failed (retry with the ARYA icon, or Sync to ARYA). The server no longer sends in the background when an Event Data row is appended.

## 0.12.0
- testEvents.html: the ARYA payload is editable per event (name, status, club_id, class_id, event_type_id, dates, times, location, region, country, ranking, contacts). What you see is what is sent; a blank field is left out; Reset returns to the calculated values. If the class or type cannot be worked out you can type the ids and send anyway. `aryaPushEvent` accepts a `payload` of edits (admin only, validated).

## 0.11.1
- ARYA errors now show the full URL that was called and what ARYA actually replied, including non-JSON replies (an HTML 404 page used to show as `{}`). A trailing slash on `MSR_BASE_URL` is ignored.

## 0.11.0
- Events keep their ARYA event id: new field **ARYA_Event_ID** on Event Data (migration 017, back-filled from earlier ARYA sends), written every time an event is sent to ARYA (Add Event, Sync to ARYA, Confirm Fixtures, the ARYA modal, the tester). Run `npm run migrate`.
- testEvents.html: filter by series, tick-boxes with select-all, and **Upload Selected** (sends each ticked event to ARYA, draft by default, and shows a per-event result and the ARYA Event ID column).

## 0.10.0
- Classes now store the ARYA **class_id** (migration 016): `ARYA_Class_Code` is replaced by `ARYA_Class_ID` on the Classes sheet/table, filled from the old code. The Class editor's ARYA Class dropdown saves the id; events look the class_id up directly. ARYA class_ids must now be unique in the ARYA Classes table. Series already stored the ARYA event_type_id in `ARYA_Race_Type`, so they are unchanged. Run `npm run migrate`.

## 0.9.4
- racingManagement.html: the Class editor's field is now "ARYA Class" and lists the ARYA class names only (no code, no class_id box); the ARYA Event Types panel has a gap above it.

## 0.9.3
- `npm run sync-home` no longer overwrites the ARYA changes: smmcApp's versions of calendarManagement.html and racingManagement.html are kept in `scripts/home-overrides/` and copied over the Home repo's pages after the sync. Delete a file there once the Home repo has the same edits. If you edit either page in `public/Home` again, copy it into `scripts/home-overrides/` too.

## 0.9.2
- racingManagement.html: the Series editor's ARYA event type dropdown shows the event type name only (the event_type_id is no longer shown). New **ARYA** section under Classes to add, change and remove the ARYA classes (code, class_id, name) and ARYA event types (event_type_id, name); each shows how many Classes / Series use it, and one in use cannot be deleted.
- New admin actions `aryaSaveClass`, `aryaDeleteClass`, `aryaSaveRaceType`, `aryaDeleteRaceType` (audited under sheets "ARYA Classes" and "ARYA Event Types"); `aryaCodes` returns the usage counts.
- As with 0.9.0, racingManagement.html is edited in `public/Home` and `sync-home` will overwrite it until the Home repo has the same edits.

## 0.9.1
- ARYA events now include `start_time` and `end_time` (HH:MM, from the event Start / Finish) and `contact_name`, `contact_phone`, `contact_email` (the series coordinator, looked up in members by name). Blank values are left out. These fields are not in the ARYA spec PDF; if ARYA answers 422, send them to ARYA support or remove them in `buildPayload` (src/arya.js).

## 0.9.0
- calendarManagement.html: "Export to Google Calendar" is now **Publish Calendar**; new **Sync to ARYA** card (sends the current season's events not yet on ARYA via `aryaSyncEvents`); Generate Fixtures now has step 2, **Confirm Fixtures** (`confirmSeasonFixtures`); new per-event **ARYA modal** (row icon, row menu, and "ARYA..." in the Edit Event modal) showing ARYA Event ID, Class code, class_id, Class, event_type_id, Event type and ranking, the payload that will be sent, a Send button and ARYA's full response.
- racingManagement.html: Class editor has **ARYA_Class_Code** (with its class_id); Series editor has **ARYA_Race_Type** (with its event_type_id) and **ARYA_Ranking**.
- New action `aryaCodes` (ARYA lookup lists for the editors); `aryaPreview` also returns the Event ID and the values that will be sent.
- NOTE: these two Home pages are edited in `public/Home`; `npm run sync-home` copies them back from the Home repo and will overwrite these changes until the same edits are made there.

## 0.8.3
- ARYA responses are now visible: `pushEvent` and `setStatus` return the HTTP code and ARYA's full response (`http`, `response`), and testEvents.html shows them in an "ARYA response" box after Send or Hide.

## 0.8.2
- ARYA event tester page: open `/tools/testEvents.html` (admin). Pick an event, edit any field in the modal, change its class or series, see the ARYA class code, race type and ranking, preview the payload, then send it to ARYA (draft by default). New admin action `aryaPreview`; `aryaPushEvent` accepts `status: "draft"`. New `/tools` static folder, which `sync-home` never touches.

## 0.8.1
- ARYA API tester: `npm run arya:test` shows the payload, `-- --send` creates a labelled draft test event on mySailingResults, `-- --cancel last` hides it again. Every call is audited.

## 0.8.0
- Committee elections work on the database: nominations, seconding, acceptance, voting, tie-break, appointment and the committee table update (`nomCtx`, `nominate`, `accept`, `decline`, `second`, `vote`, `electionStatus`, and the admin actions `adminCtx`, `startSeason`, `updateDates`, `sendReminder`, `closeNominations`, `closeVoting`, `resolveTie`). Votes are stored as keys only, so the ballot stays secret. Every election action is also written to the audit log. Needs `BALLOT_SALT`; turn on the hourly job with `ELECTION_JOBS=1`.
- Email can send HTML (`mail.send`), used by the elections; plain `mail(to, subject, text)` is unchanged.
- ARYA (mySailingResults) event upload: Add Event sends the event, `aryaPushEvent`, `aryaSetStatus` and `aryaSyncEvents` for manual use. Every call is written to the audit log. Needs `MSR_API_KEY`.
- ARYA codes: new tables `arya_classes` and `arya_race_types`, and new fields `ARYA_Class_Code` (Classes), `ARYA_Race_Type` and `ARYA_Ranking` (Series). Events with a blank ranking are sent without it.
- Season fixtures in two steps: `generateSeasonFixtures` writes a draft, `confirmSeasonFixtures` sends the season to ARYA. The Confirm Fixtures button still has to be added to calendarManagement.html.
- `exportToCalendar` adds an event to the Google calendar "Regattas - <Class>" (service account; not yet tested against Google).
- Fixed: `handlers/index.js` had lost most actions (fetch, login, results and others).

## 0.7.0
- Weather data load on the database (Open-Meteo, no key): daily forecast + current at 05:00 and observed hours at 21:00 Sydney time, retried every 30 minutes on failure, caught up at start-up if today's forecast is missing. Fills weather_daily_forecast, weather_hourly_forecast, weather_hourly_actual, weather_current; actual hours now accumulate instead of being cleared. Turn on with `WEATHER_JOBS=1`.
- New gateway actions: `getWeatherForecast` (public) and `refreshWeather` (admin; `what` = daily, hourly, actual, current; `day` back-fills an actual day).
- Fixed on port: zero values are stored as 0 (they were blanked), and relative humidity in WZ Current is stored (was lost to a typo).

## 0.6.0
- Results Management page works on the database: processed, upload and overall lists, error files, Fix, Re-queue and the processing trigger come from results_submissions (no Drive). Fixing an error file updates that submission instead of adding a new one; a failed fix leaves it unchanged.

## 0.5.1
- Standings on Home work again: `/homedata?ss=<SpreadsheetID>[&sheet=]` is answered from stored rounds ("Overall Results" plus a tab per round), replacing the Overall Results workbooks.

## 0.5.0
- admin.html shows a "What's new" card (smmcApp and engine versions, changelog) to editors and above, from the new action `getVersionInfo`. `sync-home` adds it to the Home copy.

## 0.4.3
- Home Data API reads live: the 60-second bootstrap cache is removed. `clearCache` stays as a no-op for admin.html.

## 0.4.2
- Home Data API on SQLite: public `/homedata` (bootstrap, latestResults, membershipStats, membersList, applicationsList, boatsList, reqList) and the gateway action `clearCache` for admin.html. `sync-home` points Home's `HOME_DATA_API` at `/homedata`. The legacy `?ss=` workbook discovery is not served (use `/results`).

## 0.4.1
- Social sailing is scored by default as scratch (low point, no discards) in a built-in series SOCIAL; stored as rounds. A series named SOCIAL in the database overrides it.

## 0.4.0
- Capture page (captureResults.html) now runs on the database: calendar feed, getEvent, setResults, saveCapture/loadCapture (draft + lock), uploadNew (stored as a submission, scored, event marked Processed, race report kept in rounds.notes).
- Abandoned and social uploads are recorded only.

## 0.3.1
- AI report model default is gemini-flash-latest.

## 0.3.0 (2026-12-15)
- AI race report (`genReport`, Gemini). New `.env`: GEMINI_API_KEY, GEMINI_MODEL.
- Results submissions table (migration 011) instead of file upload; listSubmissions, getSubmission, reprocessSubmission.
- `npm run rescore`; series_scores.total_points kept as the total before discards.
- DNF/DNS scored as starters + 1.

## 0.2.0
- Scoring engine, public series results page (/results), standalone mode, admin and data handlers, Home copy.

## 0.1.0
- Database, import script, login handlers.
