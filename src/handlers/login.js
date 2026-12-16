// Login actions, ported from dataGateway Auth.js. Same request fields, same JSON answers, same token format.
const crypto = require("crypto");
const { signToken } = require("../auth");

const GOOGLE_CLIENT_ID = "738246015685-4vk2o2l7nit598jvkl8r423sa4hff8rf.apps.googleusercontent.com";
const PWD_ROUNDS = 1000;

const sha256b64 = s => crypto.createHash("sha256").update(s, "utf8").digest("base64");
const lower = s => String(s || "").trim().toLowerCase();
const uuid = n => crypto.randomUUID().slice(0, n);

/** Same hash as pwdHash_(): the token secret is the pepper. */
function pwdHash(pwd, salt, secret) {
  let h = salt + pwd + secret;
  for (let i = 0; i < PWD_ROUNDS; i++) h = sha256b64(h + salt);
  return h;
}
const codeHash = (email, code, secret) => sha256b64(email + code + secret);

function sameText(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Browser name and OS from a user agent, as shown in the login log. */
function uaLabel(ua) {
  ua = String(ua || "");
  if (!ua) return "";
  const os = /iPhone|iPad/.test(ua) ? ua.match(/iPhone|iPad/)[0] : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows" : /Mac OS X|Macintosh/.test(ua) ? "Mac" : /CrOS/.test(ua) ? "ChromeOS"
    : /Linux/.test(ua) ? "Linux" : "Other";
  const b = ua.match(/(Edg|OPR|SamsungBrowser|Firefox|CriOS|Chrome|Version)\/(\d+)/);
  const name = !b ? "Browser" : ({ Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung", CriOS: "Chrome", Version: "Safari" }[b[1]] || b[1]);
  return (b ? name + " " + b[2] : name) + " · " + os;
}

function ttlMs(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'tokenTtlMin'").get();
  return (Number(row && row.value) || 60) * 60000;
}

function activeUser(db, email) {
  const u = db.prepare("SELECT * FROM users WHERE lower(email) = ? AND active = 1").get(lower(email));
  return u ? { ...u, role: lower(u.role), types: String(u.login_type || "google,code").toLowerCase() } : null;
}

function logLogin(db, { email, role = "", method, status = "SUCCESS", reason = "", userAgent = "", sessionId = "" }) {
  try {
    db.prepare(`INSERT INTO login_log (log_id, timestamp, email, role, method, status, reason, user_agent, session_id)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(uuid(8), new Date().toISOString(), lower(email), lower(role), method, status,
           String(reason).slice(0, 300), uaLabel(userAgent), sessionId);
  } catch (e) { console.error("login log failed:", e.message); }
}

function startSession(ctx, u, method, userAgent, extra = {}) {
  const sid = uuid(12), exp = Date.now() + ttlMs(ctx.db), email = lower(u.email);
  ctx.db.prepare("UPDATE users SET last_login_at = ? WHERE lower(email) = ?").run(new Date().toISOString(), email);
  logLogin(ctx.db, { email, role: u.role, method, userAgent, sessionId: sid, reason: extra.reason });
  const payload = { email, role: u.role, sid, exp, ...(extra.mc ? { mc: 1 } : {}) };
  return { token: signToken(payload, ctx.config.tokenSecret), email, name: u.name, role: u.role, exp, sid };
}

function count(db, key) {
  const r = db.prepare("SELECT count FROM throttle WHERE key = ? AND expires_at > ?").get(key, Date.now());
  return r ? r.count : 0;
}
function bump(db, key, seconds) {
  db.prepare(`INSERT INTO throttle (key, count, expires_at) VALUES (?, 1, ?)
              ON CONFLICT (key) DO UPDATE SET count = CASE WHEN expires_at > ? THEN count + 1 ELSE 1 END, expires_at = excluded.expires_at`)
    .run(key, Date.now() + seconds * 1000, Date.now());
}

const passwordLogin = Object.assign((p, ctx) => {
  const id = lower(p.userId), pwd = String(p.password || ""), ua = p.userAgent || "", secret = ctx.config.tokenSecret;
  const lock = "pw_fail:" + id, fails = count(ctx.db, lock);
  if (fails >= 5) {
    logLogin(ctx.db, { email: id, method: "password", status: "LOCKED", reason: "Too many failed attempts", userAgent: ua });
    return { error: "Too many attempts. Try again in 15 minutes." };
  }
  const row = ctx.db.prepare("SELECT * FROM users WHERE lower(email) = ?").get(id);
  const hash = pwdHash(pwd, row ? String(row.salt) : "x", secret);   // same work whether or not the user exists
  const ok = row && row.active === 1 && String(row.login_type).toLowerCase().includes("password")
          && row.pwd_hash && sameText(row.pwd_hash, hash);
  if (!ok) {
    bump(ctx.db, lock, 900);
    const n = count(ctx.db, lock);
    logLogin(ctx.db, { email: id, role: row ? row.role : "", method: "password", status: n >= 5 ? "LOCKED" : "FAILED",
                       reason: `Invalid credentials (${n}/5)`, userAgent: ua });
    return { code: "AUTH", error: "Invalid userid or password" };
  }
  ctx.db.prepare("DELETE FROM throttle WHERE key = ?").run(lock);
  const mc = row.must_change === 1;
  const s = startSession(ctx, { ...row, role: lower(row.role) }, "password", ua, { mc, reason: mc ? "Password change required" : "" });
  return { success: true, ...s, mustChange: mc };
}, { public: true });

const requestCode = Object.assign(async (p, ctx) => {
  const email = lower(p.email), u = activeUser(ctx.db, email);
  if (!u || !u.types.includes("code")) return { success: true };       // never reveals who has an account
  if (count(ctx.db, "otp_rl:" + email)) return { success: true };      // one code a minute
  const code = String(crypto.randomInt(100000, 1000000));
  ctx.db.prepare(`INSERT INTO login_codes (email, code_hash, attempts, expires_at) VALUES (?, ?, 0, ?)
                  ON CONFLICT (email) DO UPDATE SET code_hash = excluded.code_hash, attempts = 0, expires_at = excluded.expires_at`)
    .run(email, codeHash(email, code, ctx.config.tokenSecret), Date.now() + 10 * 60000);
  bump(ctx.db, "otp_rl:" + email, 60);
  await ctx.mail(email, "Your SMMC login code", `Your code is ${code}. It expires in 10 minutes.`);
  return { success: true };
}, { public: true });

const verifyCode = Object.assign((p, ctx) => {
  const email = lower(p.email), code = String(p.code || "").trim(), ua = p.userAgent || "";
  const fail = (reason, role) => {
    logLogin(ctx.db, { email, role, method: "code", status: "FAILED", reason, userAgent: ua });
    return { code: "AUTH", error: "Invalid or expired code" };
  };
  const rec = ctx.db.prepare("SELECT * FROM login_codes WHERE email = ?").get(email);
  const drop = () => ctx.db.prepare("DELETE FROM login_codes WHERE email = ?").run(email);
  if (!rec) return fail("missing_record");
  if (Date.now() > rec.expires_at) { drop(); return fail("expired"); }
  if (rec.attempts >= 5) { drop(); return fail("max_attempts"); }
  if (!sameText(rec.code_hash, codeHash(email, code, ctx.config.tokenSecret))) {
    ctx.db.prepare("UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?").run(email);
    return fail("hash_mismatch");
  }
  const u = activeUser(ctx.db, email);
  drop();
  if (!u || !u.types.includes("code")) return fail("user_not_allowed", u && u.role);
  return { success: true, ...startSession(ctx, u, "code", ua) };
}, { public: true });

const login = Object.assign(async (p, ctx) => {     // Google sign-in
  const ua = p.userAgent || "", get = ctx.fetch || fetch;
  const r = await get("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(p.idToken || ""));
  if (r.status !== 200) {
    logLogin(ctx.db, { email: "", method: "google", status: "FAILED", reason: "Invalid Google token response", userAgent: ua });
    return { code: "AUTH", error: "Login failed" };
  }
  const g = await r.json(), email = lower(g.email);
  if (g.aud !== GOOGLE_CLIENT_ID || String(g.email_verified) !== "true") {
    logLogin(ctx.db, { email, method: "google", status: "FAILED", reason: "Unverified email or audience mismatch", userAgent: ua });
    return { code: "AUTH", error: "Login failed" };
  }
  const u = activeUser(ctx.db, email);
  if (!u || !u.types.includes("google")) {
    logLogin(ctx.db, { email, role: u && u.role, method: "google", status: "FAILED", reason: "User not authorized for Google login", userAgent: ua });
    return { code: "AUTH", error: "Login failed" };
  }
  return { success: true, ...startSession(ctx, u, "google", ua) };
}, { public: true });

function changePassword(p, ctx) {
  const next = String(p.newPassword || "");
  if (next.length < 10) return { error: "Password must be at least 10 characters." };
  const row = ctx.db.prepare("SELECT * FROM users WHERE lower(email) = ?").get(lower(ctx.user.email));
  if (!row || !row.pwd_hash || !sameText(row.pwd_hash, pwdHash(String(p.oldPassword || ""), String(row.salt), ctx.config.tokenSecret))) {
    return { error: "Current password is incorrect." };
  }
  const salt = crypto.randomUUID();
  ctx.db.prepare("UPDATE users SET salt = ?, pwd_hash = ?, must_change = 0 WHERE lower(email) = ?")
    .run(salt, pwdHash(next, salt, ctx.config.tokenSecret), lower(ctx.user.email));
  const exp = Date.now() + ttlMs(ctx.db), u = ctx.user;
  return { success: true, token: signToken({ email: u.email, role: u.role, sid: u.sid, exp }, ctx.config.tokenSecret),
           email: u.email, name: u.name, role: u.role, exp, sid: u.sid };
}

const seen = new Map();   // page view de-duplication, 15 minutes, as the Apps Script cache did
function trackPageView(p, ctx) {
  const page = String(p.page || "index.html").trim().slice(0, 120) || "index.html";
  const { email, role, sid } = ctx.user;
  const key = `${email}|${sid || "nosid"}|${page.toLowerCase()}`, now = Date.now();
  if ((seen.get(key) || 0) > now) return { success: true, tracked: false, deduplicated: true };
  seen.set(key, now + 900000);
  if (seen.size > 5000) for (const [k, t] of seen) if (t < now) seen.delete(k);
  ctx.db.prepare(`INSERT INTO page_views (view_id, timestamp, email, role, page, user_agent, session_id)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(uuid(8), new Date().toISOString(), email, role, page, uaLabel(p.userAgent), sid || "");
  return { success: true, tracked: true, page };
}

module.exports = { passwordLogin, requestCode, verifyCode, login, changePassword, trackPageView, pwdHash, uaLabel };
