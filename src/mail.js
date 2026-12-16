// Sends email with SMTP: mail(to, subject, text) for plain text, mail.send({ to, cc, subject, html }) for HTML. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM in .env.
const nodemailer = require("nodemailer");

function createMailer(env = process.env) {
  if (!env.SMTP_HOST) {
    const off = async () => { throw new Error("Email is not set up: add SMTP_HOST, SMTP_USER, SMTP_PASS and MAIL_FROM to .env"); };
    off.send = off;
    return off;
  }
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: Number(env.SMTP_PORT) === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  const from = env.MAIL_FROM || env.SMTP_USER;
  const mail = (to, subject, text) => transport.sendMail({ from, to, subject, text });
  mail.send = ({ to, cc, bcc, replyTo, subject, html, text, attachments, messageId }) => transport.sendMail({ from: env.SENDER_NAME ? `"${env.SENDER_NAME}" <${from}>` : from, to, cc, bcc, replyTo, subject, html, text, attachments, messageId });   // HTML mail (elections, email management)
  return mail;
}

module.exports = { createMailer };
