// Reads the mailbox that receives replies (IMAP) and returns the headers reply checking needs. Kept apart so tests can pass their own reader.
const { ImapFlow } = require("imapflow");

const ids = s => String(s || "").match(/<[^>]+>/g) || [];
const headerOf = (buf, name) => {
  const text = String(buf || "").replace(/\r?\n[ \t]+/g, " ");
  const m = text.match(new RegExp("^" + name + ":\\s*(.*)$", "im"));
  return m ? m[1] : "";
};

/** [{ from, date, subject, refs:[<message-id>] }] for messages received since a date. */
async function fetchSince(config, since) {
  if (!config.imapHost) throw new Error("Reply checking is not set up: add IMAP_HOST, IMAP_USER and IMAP_PASS to .env");
  const client = new ImapFlow({ host: config.imapHost, port: config.imapPort, secure: config.imapPort === 993, logger: false, auth: { user: config.imapUser, pass: config.imapPass } });
  const out = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock(config.imapFolder || "INBOX");
    try {
      for await (const m of client.fetch({ since }, { envelope: true, headers: ["references", "in-reply-to"] })) {
        const h = m.headers ? m.headers.toString() : "";
        const from = m.envelope && m.envelope.from && m.envelope.from[0] ? String(m.envelope.from[0].address || "").toLowerCase() : "";
        out.push({ from, date: m.envelope && m.envelope.date ? new Date(m.envelope.date) : new Date(), subject: (m.envelope && m.envelope.subject) || "", refs: [...ids(headerOf(h, "in-reply-to")), ...ids(headerOf(h, "references"))] });
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return out;
}

/** Website form emails: [{ messageId, date, from, replyTo, subject, text }] for messages from `from` whose subject contains `subject`, received since a date. */
async function fetchForms(config, { since, from, subject }) {
  if (!config.imapHost) throw new Error("Web query forwarding is not set up: add IMAP_HOST, IMAP_USER and IMAP_PASS to .env");
  const { simpleParser } = require("mailparser");
  const client = new ImapFlow({ host: config.imapHost, port: config.imapPort, secure: config.imapPort === 993, logger: false, auth: { user: config.imapUser, pass: config.imapPass } });
  const out = [];
  await client.connect();
  try {
    const lock = await client.getMailboxLock(config.imapFolder || "INBOX");
    try {
      const uids = await client.search({ since, from, subject }, { uid: true });
      for await (const m of client.fetch((uids || []).slice(-50), { source: true }, { uid: true })) {
        const p = await simpleParser(m.source);
        const rt = p.replyTo && p.replyTo.value && p.replyTo.value[0] ? p.replyTo.value[0].address : "";
        out.push({ messageId: p.messageId || "", date: p.date || new Date(), from: p.from && p.from.value[0] ? p.from.value[0].address : "", replyTo: rt || "", subject: p.subject || "", text: p.text || "" });
      }
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
  return out;
}
module.exports = { fetchSince, fetchForms, ids, headerOf };
