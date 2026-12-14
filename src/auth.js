const crypto = require("crypto");

// Matches Apps Script Utilities.base64EncodeWebSafe: URL-safe alphabet, padding kept.
const b64ws = buf => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_");
const fromB64ws = s => Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");

const sig = (b, secret) => b64ws(crypto.createHmac("sha256", secret).update(b, "utf8").digest());

/** Same token format as dataGateway signToken(): base64ws(JSON) + "." + base64ws(HMAC-SHA256). */
function signToken(payload, secret) {
  const b = b64ws(Buffer.from(JSON.stringify(payload), "utf8"));
  return b + "." + sig(b, secret);
}

/** Payload if the signature is valid and not expired, else null. Port of SMMC Common verifyToken(). */
function verifyToken(token, secret) {
  if (!token || !secret || String(token).indexOf(".") < 0) return null;
  const [b, s] = String(token).split(".");
  const expected = Buffer.from(sig(b, secret));
  const given = Buffer.from(String(s));
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(fromB64ws(b).toString("utf8"));
    return p.exp > Date.now() ? p : null;
  } catch (_) { return null; }
}

/** Port of SMMC Common callerOk(): internal key (server-to-server) or a valid user token. */
function callerOk(p, { tokenSecret, internalKey }) {
  p = p || {};
  const sent = p.internalKey || p.key;
  if (internalKey && sent && String(sent) === internalKey) return true;
  return !!verifyToken(p.token, tokenSecret);
}

module.exports = { signToken, verifyToken, callerOk };
