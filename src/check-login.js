// npm run check-login -- <email> <password>
// Tells you whether Express would accept this password for this user, using the imported hash. Nothing is changed.
const { dbPath, tokenSecret } = require("./config");
const { openDb } = require("./db");
const { pwdHash } = require("./handlers/login");

const [email, password] = process.argv.slice(2);
if (!email || !password) { console.error("Usage: npm run check-login -- <email> <password>"); process.exit(1); }
if (!tokenSecret) { console.error("TOKEN_SECRET is not set in .env (it must equal the one in Apps Script)"); process.exit(1); }

const row = openDb(dbPath).prepare("SELECT * FROM users WHERE lower(email) = ?").get(email.trim().toLowerCase());
if (!row) console.log("No such user in the database.");
else if (!row.pwd_hash) console.log("This user has no password set (code or Google login only).");
else console.log(pwdHash(password, String(row.salt), tokenSecret) === row.pwd_hash
  ? "MATCH: Express will accept this password."
  : "NO MATCH: wrong password, or TOKEN_SECRET differs from Apps Script.");
