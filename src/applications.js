// Membership applications: public form, nominator/seconder confirmation, committee voting, approval, payment and new member.
// Statuses: Received, In Progress, Nomination Declined, Awaiting Approval, In Deliberation, Awaiting Payment, Processed, Cancelled, Expired.
// Links in emails carry a random token kept in application_tokens (type, who, application, used, expiry); committee "view" links are signed and stateless.
const crypto = require("crypto");
const { audit } = require("./access");
const club = require("./club");

const S = { RECEIVED: "Received", IN_PROGRESS: "In Progress", DECLINED: "Nomination Declined", AWAITING: "Awaiting Approval", DELIBERATION: "In Deliberation",
  PAYMENT: "Awaiting Payment", PROCESSED: "Processed", CANCELLED: "Cancelled", EXPIRED: "Expired" };
const CLOSED = [S.PROCESSED, S.CANCELLED, S.EXPIRED];
const NO_REMINDER = [S.PROCESSED, S.CANCELLED, S.EXPIRED, S.DECLINED, S.PAYMENT];
const RESUBMIT_DAYS = 7, PAYMENT_DAYS = 28, VIEW_LINK_DAYS = 30, TOKEN_DAYS = 14;
const APPROVAL_TEMPLATE = "TMMEMBERAPPROVED";

const TZ = "Australia/Sydney";
const stamp = (d = new Date()) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
const addDays = (n, from = new Date()) => new Date(from.getTime() + n * 864e5);
const norm = s => String(s ?? "").trim().toLowerCase();
const esc = club.esc;
const isTrue = club.isTrue;
const baseUrl = c => c.publicUrl || "";
const link = (c, token) => `${baseUrl(c)}/apply?token=${encodeURIComponent(token)}`;

// ---- data ----
const byRowId = (db, id) => db.prepare("SELECT * FROM applications WHERE trim(row_id) = ?").get(String(id || "").trim());
const nameOf = a => `${a.first_name || ""} ${a.surname || ""}`.trim();
function note(db, rowId, text) {
  const a = byRowId(db, rowId);
  db.prepare("UPDATE applications SET processed_notes = ? WHERE trim(row_id) = ?").run((a.processed_notes || "") + text + "\n", String(rowId).trim());
}
function setStatus(db, rowId, status) {
  db.prepare("UPDATE applications SET status = ?, last_status_updated = ? WHERE trim(row_id) = ?").run(status, stamp(), String(rowId).trim());
  note(db, rowId, `Status changed to ${status} at: ${stamp()}`);
}
const set = (db, rowId, fields) => db.prepare(`UPDATE applications SET ${Object.keys(fields).map(k => `"${k}" = ?`).join(", ")} WHERE trim(row_id) = ?`).run(...Object.values(fields), String(rowId).trim());
function bumpReminder(db, rowId) { set(db, rowId, { reminder_date: stamp(addDays(2)), last_status_updated: stamp() }); }

const activeMembers = db => {
  const seen = new Map();
  for (const m of db.prepare("SELECT member_name, email, active FROM members ORDER BY rowid").all()) {
    const name = String(m.member_name || "").trim();
    if (name && isTrue(m.active) && !seen.has(name)) seen.set(name, { name, email: String(m.email || "").trim() });
  }
  return [...seen.values()];
};
const findActive = (db, name) => activeMembers(db).find(m => norm(m.name) === norm(name)) || null;
const membersList = db => [...new Set(activeMembers(db).map(m => m.name))].sort();

function validateSupporters(db, nominator, seconder) {
  if (!nominator || !seconder) throw new Error("Please select a nominator and a seconder.");
  if (norm(nominator) === norm(seconder)) throw new Error("The nominator and seconder must be different members.");
  for (const n of [nominator, seconder]) if (!findActive(db, n)) throw new Error(`${n} is not an active club member.`);
}

const committee = db => db.prepare("SELECT * FROM committee ORDER BY rowid").all().map(r => ({ role: r.role, member: r.member, email: r.email, notify: isTrue(r.notify_member_application), approve: isTrue(r.approve_member_application) }));
const approvers = db => committee(db).filter(c => c.approve && c.email);
const notifiers = db => committee(db).filter(c => c.notify && c.email);
const isCommitteeEmail = (db, email) => !!norm(email) && committee(db).some(c => norm(c.email) === norm(email));

// ---- tokens ----
function issue(db, type, who, rowId, expiry) {
  const token = crypto.randomBytes(24).toString("hex");
  db.prepare("INSERT INTO application_tokens (token, type, committee, row_index, used, expiry) VALUES (?,?,?,?,?,?)").run(token, type, who, rowId, "FALSE", expiry.toISOString());
  return token;
}
function validate(db, token) {
  const t = db.prepare("SELECT * FROM application_tokens WHERE token = ?").get(String(token || "").trim());
  if (!t) return { valid: false, reason: "Invalid token." };
  if (isTrue(t.used)) return { valid: false, reason: "This link has already been used." };
  if (t.expiry && new Date(t.expiry) < new Date()) return { valid: false, reason: "This link has expired." };
  const a = byRowId(db, t.row_index);
  if (!a) return { valid: false, reason: "Application not found." };
  if (CLOSED.includes(a.status)) return { valid: false, reason: "Application has already been closed." };
  return { valid: true, rowId: t.row_index, cName: t.committee, type: t.type, app: a };
}
const markUsed = (db, token) => db.prepare("UPDATE application_tokens SET used = 'TRUE' WHERE token = ?").run(String(token || "").trim());
const invalidateFor = (db, rowId) => db.prepare("UPDATE application_tokens SET used = 'TRUE' WHERE trim(row_index) = ?").run(String(rowId).trim());

const sign = (secret, raw) => crypto.createHmac("sha256", secret || "smmc").update(raw).digest("base64url");
/** Signed stateless committee link to the application details page, valid 30 days. */
function viewToken(config, email, rowId, now = new Date()) { const raw = `view|${norm(email)}|${rowId}|${addDays(VIEW_LINK_DAYS, now).getTime()}`; return Buffer.from(raw + "|" + sign(config.tokenSecret, raw)).toString("base64url"); }
function readViewToken(config, token) {
  try {
    const parts = Buffer.from(String(token), "base64url").toString().split("|");
    if (parts.length !== 5 || parts[0] !== "view") return null;
    const raw = parts.slice(0, 4).join("|");
    const a = Buffer.from(sign(config.tokenSecret, raw)), b = Buffer.from(parts[4]);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return { email: parts[1], rowId: parts[2], expires: Number(parts[3]) };
  } catch (_) { return null; }
}

// ---- email ----
const send = (ctx, m) => ctx.mail.send(m);
const wrap = (inner) => inner;
const button = (url, text, bg = "#2c7") => `<a href="${url}" style="padding:10px 16px;background:${bg};color:#fff;text-decoration:none;border-radius:6px;display:inline-block">${text}</a>`;
const fill = (s, vars) => String(s ?? "").replace(/#\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
function template(db, id, vars) {
  const t = db.prepare("SELECT * FROM email_templates WHERE template_id = ?").get(id);
  if (!t) throw new Error(`Email template ${id} not found.`);
  const sig = t.signature && db.prepare("SELECT body FROM signatures WHERE signature_id = ?").get(String(t.signature).trim());
  return { cc: t.default_cc || undefined, bcc: t.default_bcc || undefined, subject: `${String(t.subject_prefix || "").trim()} ${fill(t.default_subject, vars)}`.trim(), html: fill(t.body, vars) + (sig ? sig.body : "") };
}

function fees(db, config, type) {
  const full = /full/i.test(type), short = full ? "Full" : "Affiliate";
  const s = k => club.setting(db, config, k);
  const joining = Number(s("joiningFee")) || 0;
  const own = Number(s(full ? "fullFee" : "affiliateFee"));
  const annual = own > 0 ? own : (Number(s("annualFee")) || 0) + (full ? Number(s("nswryaFee")) || 0 : 0);
  return { type: short, joining, annual, total: joining + annual };
}

// ---- submit ----
function learnClasses(db, boats) {
  const have = new Set(db.prepare("SELECT class_name n FROM classes").all().map(r => norm(r.n)));
  for (const b of boats || []) {
    const c = String((b && b.boatClass) || "").trim();
    if (c && !have.has(norm(c))) {
      const next = (db.prepare("SELECT max(CAST(class_id AS INTEGER)) m FROM classes").get().m || 0) + 1;
      db.prepare("INSERT INTO classes (class_id, class_name) VALUES (?, ?)").run(String(next), c); have.add(norm(c));
    }
  }
}
const boatClasses = db => [...new Set(db.prepare("SELECT class_name n FROM classes").all().map(r => String(r.n || "").trim()).filter(Boolean))].sort();

async function sendSupporterRequest(ctx, rowId, type, memberName) {
  const { db } = ctx, a = byRowId(db, rowId), m = findActive(db, memberName), email = m && m.email;
  const role = type === "Nominating" ? "nominator" : "seconder";
  if (!email) { note(db, rowId, `No email on file for ${role} ${memberName}; request not sent at: ${stamp()}`); return false; }
  const url = link(ctx.config, issue(db, type, memberName, rowId, addDays(TOKEN_DAYS))), who = nameOf(a), when = stamp();
  await send(ctx, { to: email, subject: `Membership ${type === "Nominating" ? "nomination" : "seconding"} for ${who}`,
    text: `Dear member,\n${who} has applied to join the club and named you as their ${role}.\nSubmitted: ${when}\nPlease confirm whether you support the application, with any comments, using this form:\n${url}\n\nYour Admin AutoBot`,
    html: `<p>Dear member,</p><p><b>${esc(who)}</b> has applied to join the club and named you as their ${role}.</p><p>Submitted: ${when}</p><p>Please confirm whether you support the application, with any comments:</p><p>${button(url, `Open the ${role} form`)}</p><p>Best regards,<br>Your Admin AutoBot</p>` });
  note(db, rowId, `${type} request sent to ${memberName} (${email}) at: ${when}`);
  return true;
}

async function submitApplication(ctx, f) {
  const { db } = ctx;
  try {
    validateSupporters(db, f.nominator, f.seconder);
    for (const [k, label] of [["firstName", "first name"], ["surname", "surname"], ["email", "email"]]) if (!String(f[k] || "").trim()) throw new Error(`Please enter your ${label}.`);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(f.email).trim())) throw new Error("Please enter a valid email address.");
    learnClasses(db, f.boats);
    const rowId = (Date.now().toString(36) + crypto.randomBytes(4).toString("hex")).toLowerCase(), when = stamp();
    db.prepare(`INSERT INTO applications (row_id, status, timestamp, email_address, first_name, surname, address_line, postal_code, phone_number, emergency_contact, emergency_contact_number,
      membership_type, name_of_current_club, nominating_member_name, seconders_member_name, disclaimer, city, reminder_date, processed_notes, last_status_updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(rowId, S.RECEIVED, when, f.email.trim(), f.firstName, f.surname, f.address, f.pCode, f.phone, f.eContact, f.eContactPh, f.membershipType, f.currentClub, f.nominator, f.seconder,
        f.disclaimer ? "Yes" : "No", f.city, stamp(addDays(2)), `Application received via Web Form at: ${when}\n`, when);
    audit(db, { email: f.email }, "append", "apps", "Membership Applications", rowId, `${f.firstName} ${f.surname}`, "", "Received");
    const warn = [];
    for (const [t, n] of [["Nominating", f.nominator], ["Seconding", f.seconder]]) { try { await sendSupporterRequest(ctx, rowId, t, n); } catch (e) { note(db, rowId, `${t} email to ${n} FAILED: ${e.message}`); warn.push(e.message); } }
    return { success: true, message: `Application for ${f.firstName} ${f.surname}`.trim() + " submitted successfully!" };
  } catch (e) { return { success: false, message: e.message || String(e) }; }
}

// ---- status engine ----
async function updateNominationStatus(ctx, rowId) {
  const { db } = ctx, a = byRowId(db, rowId);
  let status = a.status;
  if (a.nomination_date && a.seconders_nomination_date && status !== S.AWAITING) {
    status = S.AWAITING; set(db, rowId, { status }); note(db, rowId, `Status Changed at: ${stamp()} new status: ${status}`);
    await sendCommitteeApprovalRequest(ctx, rowId);
    await committeeNotice(ctx, rowId, "New Application Ready for Review", "Both supporters have responded and this application is ready for committee review. Voting members will receive a separate secure voting link.");
  } else if ((a.nomination_date || a.seconders_nomination_date) && status === S.RECEIVED) {
    status = S.IN_PROGRESS; set(db, rowId, { status }); note(db, rowId, `Status Changed at: ${stamp()}, new status: ${status}`);
  }
  bumpReminder(db, rowId);
  return status;
}

const parseList = v => String(v || "").split(",").map(s => s.trim()).filter(Boolean);

async function checkForFinalApproval(ctx, rowId) {
  const { db } = ctx, a = byRowId(db, rowId);
  if (CLOSED.includes(a.status) || a.status === S.PAYMENT) return;
  if (isTrue(a.membership_approved) && a.rejection_reason) { set(db, rowId, { membership_approved: "FALSE" }); note(db, rowId, "Approval cannot be granted while a rejection reason is recorded."); return; }
  const votesFor = parseList(a.votes_for), against = parseList(a.votes_against), need = approvers(db).length;
  if (against.length) { set(db, rowId, { membership_approved: "FALSE" }); await finalize(ctx, rowId, "Rejected", against.join(", ")); return; }
  if (need > 0 && votesFor.length === need) {
    note(db, rowId, `New application votes tallied Approved decision added at ${new Date().toISOString()}`);
    set(db, rowId, { membership_approved: "TRUE" });
    await finalize(ctx, rowId, "Approved", "All committee members voted in favour"); return;
  }
  if ([S.RECEIVED, S.IN_PROGRESS].includes(a.status) && votesFor.length) { set(db, rowId, { status: S.AWAITING, last_status_updated: stamp() }); note(db, rowId, `Status changed to ${S.AWAITING} at ${new Date().toISOString()}`); }
}

async function finalize(ctx, rowId, decision, reason) {
  const { db } = ctx, a = byRowId(db, rowId), now = new Date();
  if (a.timestamp) { const d = (now - new Date(String(a.timestamp).replace(" ", "T") + "+11:00")) / 864e5; if (isFinite(d)) set(db, rowId, { turnaround_time: d }); }
  invalidateFor(db, rowId);
  note(db, rowId, `Decision: ${decision} at ${stamp()}. Reason: ${reason}`);
  set(db, rowId, { status: decision === "Approved" ? S.PAYMENT : S.PROCESSED, last_status_updated: stamp() });
  if (decision === "Approved") { const exp = stamp(addDays(PAYMENT_DAYS)); set(db, rowId, { reminder_date: exp }); note(db, rowId, `Approval expires if fees are not paid by ${exp.slice(0, 10)}`); }
  audit(db, ctx.user || { email: "Admin AutoBot" }, "decision", "apps", "Membership Applications", rowId, nameOf(a), a.status, decision);
  try { await sendFinalApplicantEmail(ctx, rowId, decision); note(db, rowId, `${decision} email sent to applicant at ${stamp()}`); }
  catch (e) { note(db, rowId, `${decision} email to applicant FAILED: ${e.message}`); }
  if (decision === "Approved") { try { await requestNewMemberPayment(ctx, rowId); } catch (e) { note(db, rowId, `Payment request to Treasurer FAILED: ${e.message}`); } }
}

async function sendFinalApplicantEmail(ctx, rowId, decision) {
  const { db, config } = ctx, a = byRowId(db, rowId);
  if (decision === "Approved") {
    const f = fees(db, config, a.membership_type), exp = new Date(String(a.reminder_date || "").replace(" ", "T") + "+11:00");
    const portal = config.loginUrl || (baseUrl(config) ? baseUrl(config) + "/Home/login.html" : "");
    const vars = { expiryDate: isNaN(exp) ? "" : exp.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: TZ }), firstName: a.first_name, applicantName: nameOf(a), membershipType: f.type,
      joiningFee: f.joining.toFixed(2), annualFee: f.annual.toFixed(2), totalFee: f.total.toFixed(2),
      whatsappUrl: config.club.whatsApp || "", facebookUrl: config.club.facebook || "", websiteUrl: config.club.website || "", portalUrl: portal };
    const m = template(db, APPROVAL_TEMPLATE, vars);
    await send(ctx, { to: a.email_address, ...m });
  } else {
    await send(ctx, { to: a.email_address, subject: "Application Rejected",
      text: "Dear Applicant,\nWe regret to inform you that your application has not been approved.\nWe thank you for your interest in joining our club.\n\nBest regards,\nThe SMMC Committee",
      html: "<p>Dear Applicant,</p><p>We regret to inform you that your application has not been approved.</p><p>We thank you for your interest in joining our club.</p><p>Best regards,<br>The SMMC Committee</p>" });
  }
}

async function sendCommitteeApprovalRequest(ctx, rowId) {
  const { db, config } = ctx, a = byRowId(db, rowId), who = nameOf(a), when = a.timestamp;
  for (const c of approvers(db)) {
    const url = link(config, issue(db, "vote", c.member || c.email, rowId, addDays(TOKEN_DAYS))), view = link(config, viewToken(config, c.email, rowId));
    await send(ctx, { to: c.email, subject: "New membership application awaiting your vote: " + who,
      text: `Dear ${c.member},\nA membership application for ${who} has been processed and is now awaiting your official vote.\nApplicant: ${who}\nEmail: ${a.email_address}\nSubmitted: ${when}\n\nPlease click the secure link below to cast your vote (Approved or Rejected with reason):\n${url}\n\nReview the application details here:\n${view}\n\nBest regards,\nYour Admin AutoBot`,
      html: `<p>Dear ${esc(c.member)},</p><p>An application for <b>${esc(who)}</b> has been processed and is now awaiting your official vote.</p><ul><li>Applicant: ${esc(who)}</li><li>Email: ${esc(a.email_address)}</li><li>Submitted: ${esc(when)}</li></ul><p><b>Please cast your vote using the secure link below:</b></p><p>${button(url, "Cast Your Vote Now", "#4CAF50")}</p><p>You can review the application details here:<br><a href="${view}">View the application (committee only)</a></p><p>Best regards,<br>Your Admin AutoBot</p>` });
    note(db, rowId, `Approval vote request sent to: ${c.email} at: ${stamp()}`);
  }
}

async function sendDeliberationEmails(ctx, rowId) {
  const { db, config } = ctx, a = byRowId(db, rowId), who = nameOf(a);
  for (const c of approvers(db)) {
    const url = link(config, issue(db, "vote", c.member || c.email, rowId, addDays(TOKEN_DAYS))), view = link(config, viewToken(config, c.email, rowId));
    await send(ctx, { to: c.email, subject: "Membership application now in deliberation: " + who,
      text: `Dear ${c.member},\nA membership application for ${who} has been rejected by a voting committee member. All votes have been cancelled and a revote will now commence. In the revote, the first rejection declines the application. Please discuss the application with the other voting committee members.\n\nApplicant: ${who}\nEmail    : ${a.email_address}\nSubmitted: ${a.timestamp}\n\nRejector : ${a.votes_against}\nReason   : ${a.rejection_reason}\n\nPlease click the secure link below to cast your vote (Approved or Rejected with reason):\n${url}\n\nReview the application details here (committee only):\n${view}\n\nBest regards,\nYour Admin AutoBot`,
      html: `<p>Dear ${esc(c.member)},</p><p>The application for <b>${esc(who)}</b> has been rejected by a voting committee member. All votes have been cancelled and a revote will now commence. In the revote, the first rejection declines the application.</p><p>Please discuss the application with the other voting committee members.</p><ul><li>Applicant: ${esc(who)}</li><li>Email: ${esc(a.email_address)}</li><li>Submitted: ${esc(a.timestamp)}</li></ul><p>Rejector: ${esc(a.votes_against)}</p><p>Reason: ${esc(a.rejection_reason)}</p><p><b>Please cast your vote using the secure link below:</b></p><p>${button(url, "Cast Your Vote Now", "#4CAF50")}</p><p><a href="${view}">View application in your browser</a></p><p>Best regards,<br>Your Admin AutoBot</p>` });
    note(db, rowId, `Approval re-vote request sent to: ${c.email} at: ${stamp()}`);
  }
}

async function initiateDeliberation(ctx, rowId) {
  const { db } = ctx;
  invalidateFor(db, rowId);
  const a = byRowId(db, rowId);
  await sendDeliberationEmails(ctx, rowId);
  set(db, rowId, { votes_for: null, votes_against: null, status: S.DELIBERATION });
  bumpReminder(db, rowId);
  note(db, rowId, `Status changed to ${S.DELIBERATION} at ${stamp()}`);
  return a;
}

// ---- committee notices and reminders ----
async function committeeNotice(ctx, rowId, subject, intro) {
  const { db, config } = ctx, a = byRowId(db, rowId), who = nameOf(a);
  for (const c of notifiers(db)) {
    const url = link(config, viewToken(config, c.email, rowId));
    await send(ctx, { to: c.email, subject, text: `Dear ${c.member || "Committee Member"},\n${intro}\nApplicant: ${who}\nSubmitted: ${a.timestamp}\n\nView the application (committee only):\n${url}\n\nBest regards,\nAdmin AI`,
      html: `<p>Dear ${esc(c.member || "Committee Member")},</p><p>${intro}</p><ul><li>Applicant: ${esc(who)}</li><li>Submitted: ${esc(a.timestamp)}</li></ul><p><a href="${url}">View the application</a> (committee only)</p><p>Best regards,<br>Admin AI</p>` });
  }
}

// ---- nominator / seconder answer ----
async function handleNomination(ctx, p) {
  const { db } = ctx, v = validate(db, p.token);
  if (!v.valid || !["Nominating", "Seconding"].includes(v.type)) return `Error: This voting link is already used or invalid - ${v.reason || "wrong link"}`;
  const role = v.type === "Nominating" ? "Nominator" : "Seconder", member = v.cName, rowId = v.rowId, agree = String(p.agree || "").toLowerCase(), comments = String(p.comments || "");
  if (!agree) return "Missing parameters - require rowId, member, vote and row";
  markUsed(db, p.token);
  if (agree === "yes") set(db, rowId, { [v.type === "Nominating" ? "nomination_date" : "seconders_nomination_date"]: stamp() });
  const a = byRowId(db, rowId);
  set(db, rowId, { comments: (a.comments ? a.comments + "\n" : "") + `${role}: ${agree === "yes" ? "" : "(declined) "}${comments}` });
  if (agree !== "yes") {
    note(db, rowId, `${member} declined to support the application as ${role.toLowerCase()}, comments added.`);
    await startResubmit(ctx, rowId, role, member);
    return `Thank you, ${member}. Your decision not to support the application has been recorded.`;
  }
  note(db, rowId, `Nomination agreed to by ${member}, comments added.`);
  if (byRowId(db, rowId).status !== S.DECLINED) {
    const status = await updateNominationStatus(ctx, rowId);
    if (status === S.AWAITING) await checkForFinalApproval(ctx, rowId);
  }
  bumpReminder(db, rowId);
  return `Thank you, ${member}. Your decision, Support the nomination - '${agree}', has been recorded.`;
}

async function startResubmit(ctx, rowId, role, memberName) {
  const { db, config } = ctx, a = byRowId(db, rowId), expiry = addDays(RESUBMIT_DAYS), r = role.toLowerCase();
  const url = link(config, issue(db, "Resubmit", role, rowId, expiry));
  setStatus(db, rowId, S.DECLINED);
  const by = expiry.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
  await send(ctx, { to: a.email_address, subject: `Your membership application: your ${r} could not support it`,
    text: `Dear ${a.first_name},\n\n${memberName}, your ${r}, is unable to support your membership application.\n\nYou can choose another club member as your ${r} by ${by}:\n${url}\n\nIf no replacement is chosen by then, your application will be cancelled.\n\nBest regards,\nThe Committee`,
    html: `<p>Dear ${esc(a.first_name)},</p><p>${esc(memberName)}, your ${r}, is unable to support your membership application.</p><p>You can choose another club member as your ${r} by <b>${by}</b>:</p><p>${button(url, `Choose a new ${r}`)}</p><p>If no replacement is chosen by then, your application will be cancelled.</p><p>Best regards,<br>The Committee</p>` });
  note(db, rowId, `${role} ${memberName} declined. Applicant emailed a ${RESUBMIT_DAYS}-day link to choose a replacement at: ${stamp()}`);
}

async function handleResubmit(ctx, p) {
  const { db } = ctx, v = validate(db, p.token);
  if (!v.valid || v.type !== "Resubmit") return "This link is invalid, used or expired.";
  const rowId = v.rowId, role = v.cName, a = v.app, isNom = role === "Nominator";
  const nameCol = isNom ? "nominating_member_name" : "seconders_member_name", otherCol = isNom ? "seconders_member_name" : "nominating_member_name", dateCol = isNom ? "nomination_date" : "seconders_nomination_date";
  const newName = String(p.member || "").trim(), declined = a[nameCol];
  if (!findActive(db, newName)) return `${newName || "That member"} is not an active club member.`;
  if (norm(newName) === norm(declined)) return `Please choose someone other than ${declined}.`;
  if (norm(newName) === norm(a[otherCol])) return "Your nominator and seconder must be different members.";
  const canon = findActive(db, newName).name;
  set(db, rowId, { [nameCol]: canon, [dateCol]: null });
  markUsed(db, p.token);
  note(db, rowId, `Applicant replaced ${role.toLowerCase()} ${declined} with ${canon} at: ${stamp()}`);
  await sendSupporterRequest(ctx, rowId, isNom ? "Nominating" : "Seconding", canon);
  const open = db.prepare("SELECT 1 FROM application_tokens WHERE type = 'Resubmit' AND trim(row_index) = ? AND used <> 'TRUE'").get(rowId);
  if (!open) { const now = byRowId(db, rowId); setStatus(db, rowId, (isNom ? now.seconders_nomination_date : now.nomination_date) ? S.IN_PROGRESS : S.RECEIVED); }
  bumpReminder(db, rowId);
  return `Thank you. ${canon} has been asked to support your application as ${role.toLowerCase()}.`;
}

// ---- committee vote ----
function appendVote(db, rowId, col, name) { const l = parseList(byRowId(db, rowId)[col]); if (!l.includes(name)) l.push(name); set(db, rowId, { [col]: l.join(", ") }); }
async function handleVote(ctx, p) {
  const { db } = ctx, v = validate(db, p.token);
  if (!v.valid || v.type !== "vote") return `Error: This voting link is invalid - ${v.reason || "wrong link"}`;
  const rowId = v.rowId, member = v.cName, vote = String(p.vote || "").toLowerCase(), reason = String(p.rejectionReason || "");
  if (!vote) return "Missing parameters - require rowId, member, vote and row";
  bumpReminder(db, rowId);
  const status = v.app.status;
  if (vote === "approve") { appendVote(db, rowId, "votes_for", member); note(db, rowId, `Vote FOR by ${member}`); }
  else if (vote === "reject") {
    appendVote(db, rowId, "votes_against", member); set(db, rowId, { rejection_reason: reason });
    if (status === S.DELIBERATION) note(db, rowId, `Revote AGAINST by ${member} - ${reason}. Application declined.`);
    else { note(db, rowId, `Vote AGAINST by ${member} - ${reason}`); await initiateDeliberation(ctx, rowId); }
  } else return "Missing parameters - require rowId, member, vote and row";
  markUsed(db, p.token);
  await checkForFinalApproval(ctx, rowId);
  return `Thank you, ${member}. Your vote of '${vote}' has been recorded.`;
}

// ---- payment and new member ----
const treasurerEmail = db => { const t = committee(db).find(c => norm(c.role) === "treasurer" && c.email); return t ? t.email : ""; };
async function requestNewMemberPayment(ctx, rowId) {
  const { db, config } = ctx, a = byRowId(db, rowId), who = nameOf(a), f = fees(db, config, a.membership_type);
  let to = treasurerEmail(db);
  if (!to) { to = notifiers(db).map(c => c.email).join(","); note(db, rowId, "No Treasurer in the Committee sheet; payment request sent to the notified committee instead."); }
  if (!to) throw new Error("No Treasurer or notified committee email to send the payment request to.");
  const expiry = new Date(String(a.reminder_date).replace(" ", "T") + "+11:00"), exp = isNaN(expiry) ? addDays(PAYMENT_DAYS) : expiry;
  const url = link(config, issue(db, "NewMemberPayment", "Treasurer", rowId, exp)), day = exp.toDateString();
  await send(ctx, { to, subject: `New Member Payment Expected – ${who}`,
    text: `Dear Treasurer,\n\n${who}'s membership application has been approved.\nPlease watch for their payment of $${f.total.toFixed(2)} (${f.type}). The approval expires on ${day} if unpaid.\n\nWhen it arrives, confirm it here to add them to the member register:\n${url}\n\nBest regards,\nAdmin AutoBot`,
    html: `<p>Dear Treasurer,</p><p><b>${esc(who)}</b>'s membership application has been approved.</p><p>Please watch for their payment of <b>$${f.total.toFixed(2)}</b> (${f.type}). The approval expires on <b>${day}</b> if unpaid.</p><p>When it arrives, confirm it to add them to the member register:</p><p>${button(url, "Confirm payment received")}</p><p>Best regards,<br>Admin AutoBot</p>` });
  note(db, rowId, `Payment request sent to Treasurer (${to}) at: ${stamp()}`);
}

function createViewerUser(db, email, name) {
  email = String(email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Invalid email: " + email);
  if (db.prepare("SELECT 1 FROM users WHERE lower(email) = ?").get(email)) return false;
  db.prepare("INSERT INTO users (email, role, name, active, login_type, must_change) VALUES (?, 'viewer', ?, 1, ?, 0)").run(email, String(name || "").trim(), email.endsWith("@gmail.com") ? "google,code" : "code");
  audit(db, { email: "SMMC Admin AutoBot" }, "append", "audit", "Users", email, "viewer", "", { Email: email, Role: "viewer" });
  return true;
}

function newMemberPayment(ctx, rowId) {
  const { db, config } = ctx, a = byRowId(db, rowId), who = nameOf(a), type = /full/i.test(a.membership_type) ? "Full" : "Affiliate";
  const today = new Date(), fy = club.setting(db, config, "financialYearEnd") || `${today.getMonth() >= 6 ? today.getFullYear() + 1 : today.getFullYear()}-06-30`;
  const number = (db.prepare("SELECT max(CAST(id AS INTEGER)) m FROM members").get().m || 0) + 1;
  db.prepare(`INSERT INTO members (id, active, member_name, membership, start_date, end_date, paid_up, phone, email, whatsapp, address_line, suburb, postcode, emergency_contact_name, emergency_contact_number, calendar_subscription, home_club)
    VALUES (?, 'TRUE', ?, ?, ?, ?, 'TRUE', ?, ?, 'FALSE', ?, ?, ?, ?, ?, 'FALSE', ?)`)
    .run(String(number), who, type, today.toISOString().slice(0, 10), fy, phoneDisplay(a.phone_number), a.email_address, a.address_line, a.city, a.postal_code, a.emergency_contact, phoneDisplay(a.emergency_contact_number), a.name_of_current_club);
  note(db, rowId, `Payment confirmed. Member no. ${number} added for ${who} at: ${stamp()}`);
  try { note(db, rowId, createViewerUser(db, a.email_address, who) ? `Viewer login created for ${a.email_address}` : `Login already exists for ${a.email_address}`); }
  catch (e) { note(db, rowId, `Viewer login NOT created for ${a.email_address}: ${e.message}`); }
  setStatus(db, rowId, S.PROCESSED); invalidateFor(db, rowId);
  audit(db, { email: "Admin AutoBot" }, "append", "members", "Members", String(number), who, "", { MemberName: who, Membership: type, "Paid up": true });
  return { number, name: who };
}

function confirmNewMemberPayment(ctx, token) {
  const { db } = ctx, v = validate(db, token);
  if (!v.valid || v.type !== "NewMemberPayment") return "This link is invalid, used or expired.";
  if (v.app.status !== S.PAYMENT) return "This application is not awaiting payment.";
  const m = newMemberPayment(ctx, v.rowId);
  markUsed(db, token);
  return `Payment recorded. ${m.name} is now member no. ${m.number}.`;
}

function phoneDisplay(value) {
  if (value === null || value === undefined || value === "") return "";
  let d = String(value).replace(/\D/g, "");
  if (!d) return "";
  if (d.length === 9) d = "0" + d;
  if (d.length === 8) d = "02" + d;
  if (d.length !== 10) return String(value);
  return d.startsWith("02") ? `${d.slice(0, 2)} ${d.slice(2, 6)} ${d.slice(6)}` : `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
}

// ---- timed job ----
/** Cancels declined applications past their 7 days, expires approvals unpaid after 28 days, reminds the notified committee about stalled ones. */
async function runDue(ctx, now = new Date()) {
  const { db } = ctx, out = { cancelled: 0, expired: 0, reminded: 0 }, nowStr = stamp(now);
  for (const a of db.prepare("SELECT * FROM applications WHERE status = ?").all(S.DECLINED)) {
    const late = db.prepare("SELECT 1 FROM application_tokens WHERE type = 'Resubmit' AND trim(row_index) = ? AND used <> 'TRUE' AND expiry < ?").get(String(a.row_id).trim(), now.toISOString());
    if (!late) continue;
    invalidateFor(db, a.row_id); setStatus(db, a.row_id, S.CANCELLED); out.cancelled++;
    try { await send(ctx, { to: a.email_address, subject: "Your membership application has been cancelled", text: `Dear ${a.first_name},\n\nNo replacement nominator or seconder was chosen within ${RESUBMIT_DAYS} days, so your membership application has been cancelled. You are welcome to apply again.\n\nBest regards,\nThe Committee` }); } catch (_) {}
    note(db, a.row_id, `Application cancelled: no replacement supporter within ${RESUBMIT_DAYS} days. Applicant notified at: ${nowStr}`);
  }
  for (const a of db.prepare("SELECT * FROM applications WHERE status = ?").all(S.PAYMENT)) {
    if (String(a.reminder_date || "") > nowStr || !a.reminder_date) continue;
    invalidateFor(db, a.row_id); setStatus(db, a.row_id, S.EXPIRED); note(db, a.row_id, `Approval expired: fees not paid within ${PAYMENT_DAYS} days.`); out.expired++;
  }
  for (const a of db.prepare("SELECT * FROM applications WHERE trim(coalesce(timestamp,'')) <> ''").all()) {
    if (NO_REMINDER.includes(a.status) || CLOSED.includes(a.status) || !a.reminder_date || String(a.reminder_date) > nowStr) continue;
    try { await committeeNotice(ctx, a.row_id, "Reminder: Application Pending Progress", "This application has not progressed in the last 2 days. Please review and follow up."); } catch (_) {}
    bumpReminder(db, a.row_id); note(db, a.row_id, `Reminder email sent and reminder date updated at: ${nowStr}`); out.reminded++;
  }
  return out;
}

function startApplicationJobs({ db, config, mail, fetch }) {
  if (!config.applicationJobs || !mail) return () => {};
  const t = setInterval(() => { runDue({ db, config, mail, fetch, user: { email: "Admin AutoBot" } }).catch(e => console.error("applications:", e.message)); }, 3600e3);
  t.unref && t.unref();
  return () => clearInterval(t);
}

// ---- details for the committee ----
function details(db, rowId) {
  const a = byRowId(db, rowId);
  if (!a) return null;
  const raw = String(a.comments || ""), nom = raw.match(/Nominator:\s*([\s\S]*?)(?=(?:Seconder:|$))/i), sec = raw.match(/Seconder:\s*([\s\S]*?)(?=(?:Nominator:|$))/i);
  const updated = new Date(String(a.last_status_updated || "").replace(" ", "T") + "+11:00"), urgent = !CLOSED.includes(a.status) && isFinite(updated) && (Date.now() - updated) / 864e5 >= 2;
  return { rowId: a.row_id, status: a.status, timestamp: a.timestamp, email: a.email_address, fullName: nameOf(a), address: `${a.address_line}, ${a.city}, ${a.postal_code}`, phone: a.phone_number,
    emergency: `${a.emergency_contact} (${a.emergency_contact_number})`, type: a.membership_type, currentClub: a.name_of_current_club, nominator: a.nominating_member_name, seconder: a.seconders_member_name,
    nominatorComment: nom ? nom[1].trim() : (!sec ? raw.trim() : ""), seconderComment: sec ? sec[1].trim() : "", rejectionReason: a.rejection_reason, disclaimer: a.disclaimer ? "Yes" : "No",
    votesFor: a.votes_for, votesAgainst: a.votes_against, log: a.processed_notes, statusClass: urgent ? "status-urgent" : "status-normal", lastUpdatedStr: isFinite(updated) ? updated.toLocaleDateString("en-AU") : "", approved: isTrue(a.membership_approved) };
}

module.exports = { S, stamp, submitApplication, handleNomination, handleVote, handleResubmit, confirmNewMemberPayment, membersList, boatClasses, validate, viewToken, readViewToken, details, runDue, startApplicationJobs,
  updateNominationStatus, checkForFinalApproval, isCommitteeEmail, byRowId, fees, phoneDisplay, nameOf };
