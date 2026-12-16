// Club management: paid status, renewal and update-request emails, member search, and the public member update page's data.
// Members are addressed the way the Sheet pages did: by row (first member = row 2, in table order), or by member id.
const crypto = require("crypto");
const { audit } = require("./access");

const norm = s => String(s ?? "").trim().toLowerCase();
const isTrue = v => v === true || v === 1 || /^(true|yes|active)$/i.test(String(v ?? "").trim());
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const hex = () => crypto.randomBytes(16).toString("hex");
const nowIso = () => new Date().toISOString();
const dmy = iso => { const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || ""); };

/** A club setting: settings table (club.<name>) first, then .env. */
function setting(db, config, name) {
  const r = db.prepare("SELECT value FROM settings WHERE key = ?").get("club." + name);
  return r && String(r.value).trim() !== "" ? r.value : config[name];
}

function memberRows(db) {
  return db.prepare("SELECT rowid AS _r, * FROM members ORDER BY rowid").all().map((m, i) => ({ ...m, row: i + 2 }));
}

/** The member a request means: body.id, else body.row (Sheet row number). */
function findMember(db, p) {
  const all = memberRows(db);
  const id = String(p.id ?? p.memberId ?? "").trim();
  const m = (id && all.find(x => String(x.id).trim() === id)) || (p.row && all.find(x => x.row === Number(p.row)));
  return m || null;
}

function track(db, member, status, code = hex()) {
  db.prepare("INSERT INTO member_tracking (code, timestamp, member_name, member_email, email_status) VALUES (?, ?, ?, ?, ?)")
    .run(code, nowIso(), member.member_name, member.email, status);
  return code;
}

const updateLink = (config, code) => `${config.publicUrl || ""}/member-update?id=${code}`;

async function sendPaymentReceived(ctx, m) {
  const { db, config } = ctx;
  if (!m.member_name || !m.email) throw new Error("Invalid member details provided.");
  const expiry = dmy(setting(db, config, "financialYearEnd"));
  const html = `<div style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto;padding:20px;border:1px solid #e0e0e0;border-radius:8px">
<h2 style="color:#1a73e8">Membership Payment Received</h2><p>Hello ${esc(m.member_name)},</p>
<p>Thank you for renewing your membership, your membership has been extended until ${esc(expiry)}.</p><p>Kind regards.</p><p>Your SMMC Committee</p></div>`;
  await ctx.mail.send({ to: m.email, subject: "Payment received: Membership renewed", html });
  track(db, m, "Receipt Sent");
}

/** Marks one member Active and paid up to the financial year end (or unpaid), emails the receipt. */
async function markPaid(ctx, p) {
  const { db, config, user } = ctx, m = findMember(db, p);
  if (!m || !m.member_name) throw new Error(`Member at row ${p.row} was not found in the Members list.`);
  const paid = p.isPaid === undefined ? true : isTrue(p.isPaid), before = { active: m.active, end: m.end_date, paid: m.paid_up };
  db.prepare("UPDATE members SET active = 'TRUE', end_date = ?, paid_up = ? WHERE rowid = ?")
    .run(paid ? setting(db, config, "financialYearEnd") || m.end_date : m.end_date, paid ? "TRUE" : "FALSE", m._r);
  audit(db, user, "markPaid", "members", "Members", m.id, m.member_name, JSON.stringify(before), paid ? "paid" : "unpaid");
  if (paid) { try { await sendPaymentReceived(ctx, m); } catch (e) { audit(db, user, "paymentReceipt", "members", "Members", m.id, m.member_name + ": " + e.message, "", "", "Error"); } }
  return `Updated ${m.member_name}'s membership to Active, Payment Recorded.`;
}

/** [{row,id,isPaid,name}]: paid ones become Active + paid to year end and get a receipt; unpaid ones become not active and not paid. */
async function updatePaidBatch(ctx, updates) {
  const { db, config, user } = ctx;
  let count = 0;
  for (const u of updates || []) {
    const m = findMember(db, u);
    if (!m) continue;
    count++;
    if (isTrue(u.isPaid)) {
      db.prepare("UPDATE members SET active = 'TRUE', end_date = ?, paid_up = 'TRUE' WHERE rowid = ?").run(setting(db, config, "financialYearEnd") || m.end_date, m._r);
      try { await sendPaymentReceived(ctx, m); audit(db, user, "paymentReceipt", "members", "Members", m.id, m.member_name, "", m.email); }
      catch (e) { audit(db, user, "paymentReceipt", "members", "Members", m.id, `${m.member_name}: ${e.message}`, "", "", "Error"); }
    } else db.prepare("UPDATE members SET active = 'FALSE', paid_up = 'FALSE' WHERE rowid = ?").run(m._r);
    audit(db, user, "updatePaidBatch", "members", "Members", m.id, m.member_name, "", isTrue(u.isPaid) ? "paid" : "unpaid");
  }
  return count;
}

/** Edits from the member editor: { row, updatedData:{status, membershipType, startDate, endDate, isPaid, phone, email, whatsapp, addressLine, suburb, postcode, ... } }. */
function updateMember(ctx, p) {
  const { db, user } = ctx, m = findMember(db, p), u = p.updatedData || {};
  if (!m) throw new Error("Member not found");
  const b = v => (v === undefined || v === null ? "" : typeof v === "boolean" ? (v ? "TRUE" : "FALSE") : String(v));
  const map = { active: u.status, membership: u.membershipType, start_date: u.startDate, end_date: u.endDate, paid_up: u.isPaid, phone: u.phone, email: u.email, whatsapp: u.whatsapp,
    address_line: u.addressLine, suburb: u.suburb, postcode: u.postcode, emergency_contact_name: u.emergencyContactName, emergency_contact_number: u.emergencyContactNumber,
    calendar_subscription: u.calendarSubscription, home_club: u.homeClub, committee: u.committee };
  const set = Object.entries(map).filter(([, v]) => v !== undefined);
  if (set.length) db.prepare(`UPDATE members SET ${set.map(([c]) => `"${c}" = ?`).join(", ")} WHERE rowid = ?`).run(...set.map(([, v]) => b(v)), m._r);
  audit(db, user, "updateMember", "members", "Members", m.id, u.name || m.member_name, "", JSON.stringify(u));
}

/** One member's update request email (a button to their personal update page). */
async function sendUpdateRequest(ctx, p) {
  const { db, config, user } = ctx, m = findMember(db, p);
  if (!m || !m.email) throw new Error("Invalid member details provided.");
  const link = updateLink(config, track(db, m, "Sent"));
  const html = `<div style="font-family:Arial,sans-serif;color:#333;max-width:600px;margin:0 auto;padding:20px;border:1px solid #e0e0e0;border-radius:8px">
<h2 style="color:#1a73e8">Please update Your Member Details</h2><p>Hello ${esc(m.member_name)},</p>
<p>Please take a moment to review and update your current membership information using the button below:</p>
<p style="margin:25px 0"><a href="${link}" style="background-color:#1a73e8;color:#fff;padding:12px 22px;text-decoration:none;border-radius:4px;font-weight:bold;display:inline-block">Update Details Now</a></p>
<p style="color:#666;font-size:12px;margin-top:30px">If the button above does not work, copy and paste this link into your browser:<br><a href="${link}">${link}</a></p>
<p>Many thanks</p><p>John Wyatt - Vice President</p></div>`;
  await ctx.mail.send({ to: m.email, subject: "Action Required: Update Your Member Details", html });
  audit(db, user, "sendUpdateRequest", "members", "Members", m.id, m.member_name, "", m.email);
  return { status: "success" };
}

/** Every active member gets an update link; renew = true adds the renewal fee and bank details. Returns {sent, failed}. */
async function sendAll(ctx, renew) {
  const { db, config, user } = ctx;
  const annual = Number(setting(db, config, "annualFee")) || 0, nswrya = Number(setting(db, config, "nswryaFee")) || 0;
  let sent = 0, failed = 0;
  for (const m of memberRows(db)) {
    if (!isTrue(m.active) || !m.email) continue;
    const code = hex(), fee = norm(m.membership) === "full" ? annual + nswrya : annual;
    const renewMsg = renew ? `It's membership renewal time again, please pay the annual membership fees of $${fee} into the bank account:\n\n${config.bankDetails}\n\n` : "";
    const text = `Dear ${m.member_name},\n\n${renewMsg}Please review and update your personal and boat details by clicking the link below:\n\n${updateLink(config, code)}\n\nThank you,\nSMMC Management`;
    try {
      await ctx.mail.send({ to: m.email, subject: "SMMC Member Information - Please Update Your Details", text });
      track(db, m, "Sent", code); sent++;
      audit(db, user, renew ? "sendRenewals" : "requestAllUpdates", "members", "Members", m.id, m.member_name, "", m.email);
    } catch (e) { failed++; audit(db, user, renew ? "sendRenewals" : "requestAllUpdates", "members", "Members", m.id, `${m.member_name}: ${e.message}`, "", "", "Error"); }
  }
  return { sent, failed };
}

/** Active and paid up are cleared for members whose End Date is past, once today is beyond the renew-by date plus the grace period. Returns the names. */
function resetMemberships(ctx, today = new Date()) {
  const { db, config, user } = ctx;
  const by = new Date(setting(db, config, "renewByDate")), grace = Number(setting(db, config, "gracePeriodDays")) || 0;
  if (isNaN(by)) throw new Error("Set the renew-by date first (RENEW_BY_DATE or the settings key club.renewByDate).");
  by.setDate(by.getDate() + grace);
  if (today <= by) return [];
  const done = [];
  for (const m of memberRows(db)) {
    const end = new Date(m.end_date);
    if ((isTrue(m.active) || isTrue(m.paid_up)) && !isNaN(end) && end < today) {
      db.prepare("UPDATE members SET active = 'FALSE', paid_up = 'FALSE' WHERE rowid = ?").run(m._r);
      audit(db, user, "resetMembership", "members", "Members", m.id, m.member_name, m.end_date, "inactive"); done.push(m.member_name);
    }
  }
  return done;
}

/** Plain-English member search (Gemini). Returns the model's JSON text, as the Sheet version did. */
async function queryMembers(ctx, query) {
  const { db, config } = ctx;
  if (!config.geminiApiKey) throw new Error("GEMINI_API_KEY is missing in .env.");
  const classes = {};
  for (const b of db.prepare("SELECT member, class, active FROM class_members").all()) if (isTrue(b.active)) (classes[norm(b.member)] ||= new Set()).add(String(b.class).trim());
  const data = memberRows(db).map(m => ({ memberId: m.id, active: isTrue(m.active), name: m.member_name, membershiptype: m.membership, start: m.start_date, end: m.end_date,
    paidUp: isTrue(m.paid_up), phone: m.phone || "-", email: m.email || "-", classesSailed: [...(classes[norm(m.member_name)] || [])] }));
  const system = `You are an expert database search agent. Use the provided member array to return a list to satisfy the user's intent.
SEARCH RULES:
1. Use conversational filler words like "all", "list of", "show me", "sailors", "members", "people" as insight to the intent of the query.
2. Class Matching ('classesSailed'): "DF65" matches "df65", "DF65", "DragonForce 65", or "Dragon Force 65"; "DF95" matches "df95", "DF95", "DragonFlite 95", or "Dragon Flite 95". Not case-sensitive. A query mentioning a class filters 'classesSailed'.
3. Boolean Matching: "paid" / "unpaid" refers to 'paidUp'. "active" / "inactive" refers to 'active'.
4. Membership Matching: membership types (Full, Affiliate, IOM, Expired).
OUTPUT: ONLY a valid JSON array of matching member objects, no markdown and no explanation. If none match, [].`;
  const body = { system_instruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: "Data Context:\n" + JSON.stringify(data) }, { text: "User Query: " + query }] }],
    generationConfig: { temperature: 0.1, responseMimeType: "application/json" } };
  const r = await (ctx.fetch || fetch)(`https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent?key=${config.geminiApiKey}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = JSON.parse(await r.text());
  if (j.error) throw new Error(`Gemini API Error (${j.error.code}): ${j.error.message}`);
  const t = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts[0] && j.candidates[0].content.parts[0].text;
  if (!t) throw new Error("The AI agent returned no answer.");
  return t;
}

// ---- the member's own update page (reached by the code in their email) ----
const emailForCode = (db, code) => (db.prepare("SELECT member_email FROM member_tracking WHERE trim(code) = ?").get(String(code || "").trim()) || {}).member_email || null;
const BOAT_KEYS = { Class: "class", SailNo: "sail_no", Model: "model", HRN: "hrn", GH: "gh", Active: "active" };

function memberAndBoats(db, email) {
  const m = db.prepare("SELECT rowid AS _r, * FROM members WHERE lower(trim(email)) = ? ORDER BY rowid").get(norm(email));
  if (!m) return null;
  const boats = db.prepare("SELECT rowid AS _r, * FROM class_members WHERE trim(member) = ? ORDER BY rowid").all(String(m.member_name).trim());
  const member = { MemberName: m.member_name, Phone: m.phone, email: m.email, WhatsApp: m.whatsapp, "Address Line": m.address_line, Suburb: m.suburb, PCode: m.postcode,
    "Emergency Contact Name": m.emergency_contact_name, "Emergency Contact Number": m.emergency_contact_number, Membership: m.membership, Active: m.active,
    "Paid up": m.paid_up, "End Date": m.end_date, "Home Club": m.home_club };
  return { member, boats: boats.map(b => ({ _rowNum: b._r, BoatID: b.boat_id, Active: b.active, Member: b.member, Class: b.class, SailNo: b.sail_no, Model: b.model, HRN: b.hrn, GH: b.gh })), m };
}
const classNames = db => db.prepare("SELECT class_name FROM classes ORDER BY rowid").all().map(r => String(r.class_name || "").trim()).filter(Boolean);

function getInitialData(db, code) {
  try {
    if (!code) return { status: "Error", message: "No security ID provided in link." };
    const email = emailForCode(db, code);
    if (!email) return { status: "Error", message: "Invalid or expired link code: " + code };
    const d = memberAndBoats(db, email);
    if (!d) return { status: "Error", message: "No member record found for email: " + email };
    return { status: "Success", hexCode: code, member: d.member, boats: d.boats, classes: classNames(db) };
  } catch (e) { return { status: "Error", message: "Server Error: " + e }; }
}

function processForm(db, f) {
  const code = String(f.hexCode || "").trim(), email = emailForCode(db, code);
  if (!email) return "Error: Session Expired";
  const d = memberAndBoats(db, email);
  if (!d) return "Error: Member not found";
  const who = d.m.member_name, log = (sheet, detail, before, after) => audit(db, { email: who }, "update", "members", sheet, code, detail, before, after);
  const MEM = { MemberName: "member_name", Phone: "phone", email: "email", "Address Line": "address_line", Suburb: "suburb", PCode: "postcode",
    "Emergency Contact Name": "emergency_contact_name", "Emergency Contact Number": "emergency_contact_number", WhatsApp: "whatsapp" };
  db.transaction(() => {
    for (const [h, col] of Object.entries(MEM)) {
      const nv = f["m_" + h];
      if (nv === undefined) continue;
      if (String(d.m[col] ?? "") !== String(nv)) { db.prepare(`UPDATE members SET "${col}" = ? WHERE rowid = ?`).run(String(nv), d.m._r); log("Members", h, d.m[col], nv); }
    }
    const own = new Map(d.boats.map(b => [String(b._rowNum), b]));
    for (let i = 0; f[`b_row_${i}`]; i++) {
      const rn = String(parseInt(f[`b_row_${i}`], 10)), b = own.get(rn);
      if (!b) continue;                                       // only this member's own boats can be changed
      for (const [h, col] of Object.entries(BOAT_KEYS)) {
        let nv = f[`b_${h}_${i}`];
        if (nv === undefined && h !== "Active") continue;
        if (h === "Active" || h === "GH") nv = nv === true || nv === "true" || nv === "on" || nv === "TRUE" ? "TRUE" : "FALSE";
        const was = db.prepare(`SELECT "${col}" v FROM class_members WHERE rowid = ?`).get(Number(rn)).v;
        if (String(was ?? "") !== String(nv)) { db.prepare(`UPDATE class_members SET "${col}" = ? WHERE rowid = ?`).run(String(nv), Number(rn)); log("ClassMembers", `Boat[Row:${rn}].${h}`, was, nv); }
      }
    }
    db.prepare("UPDATE member_tracking SET email_status = 'Updated', response_date = ? WHERE trim(code) = ?").run(nowIso(), code);
  })();
  return "Success";
}

function addNewBoat(db, b) {
  const email = emailForCode(db, String(b.hexCode || "").trim());
  if (!email) return { status: "Error", message: "Invalid or expired link" };
  const d = memberAndBoats(db, email);
  if (!d) return { status: "Error", message: "Member record not found" };
  const next = db.prepare("SELECT max(CAST(boat_id AS INTEGER)) m FROM class_members").get().m || 0;
  db.prepare("INSERT INTO class_members (boat_id, active, member, class, sail_no, model, hrn, gh) VALUES (?, 'TRUE', ?, ?, ?, ?, ?, ?)")
    .run(String(next + 1), d.m.member_name, b.new_Class || "", b.new_SailNo || "", b.new_Model || "", b.new_HRN || "", b.new_GH === true || b.new_GH === "true" ? "TRUE" : "FALSE");
  audit(db, { email: d.m.member_name }, "append", "members", "ClassMembers", b.hexCode, "Boat added", "", `ID:${next + 1}, Class:${b.new_Class}, SailNo:${b.new_SailNo}`);
  const again = memberAndBoats(db, email);
  return { status: "Success", boats: again.boats, classes: classNames(db) };
}

module.exports = { setting, markPaid, updatePaidBatch, updateMember, sendUpdateRequest, sendAll, resetMemberships, queryMembers, getInitialData, processForm, addNewBoat, memberRows, findMember, isTrue, esc, hex };
