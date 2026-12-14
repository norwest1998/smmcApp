const test = require("node:test");
const assert = require("node:assert");
const { signToken, verifyToken, callerOk } = require("../src/auth");

const secret = "s3cret";

test("round-trips a token and rejects tampering or expiry", () => {
  const t = signToken({ email: "a@b.c", exp: Date.now() + 60000 }, secret);
  assert.equal(verifyToken(t, secret).email, "a@b.c");
  assert.equal(verifyToken(t, "other"), null);
  assert.equal(verifyToken(t.replace(/^./, "x"), secret), null);
  assert.equal(verifyToken(signToken({ exp: Date.now() - 1 }, secret), secret), null);
});

test("keeps Apps Script base64EncodeWebSafe padding", () => {
  const t = signToken({ e: "x", exp: 1 }, secret);
  assert.match(t.split(".")[1], /=$/); // 32-byte HMAC -> 44 chars ending in '='
});

test("callerOk accepts the internal key or a valid token", () => {
  const cfg = { tokenSecret: secret, internalKey: "k" };
  assert.ok(callerOk({ key: "k" }, cfg));
  assert.ok(callerOk({ token: signToken({ exp: Date.now() + 1000 }, secret) }, cfg));
  assert.ok(!callerOk({ key: "nope" }, cfg));
});
