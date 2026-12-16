-- Email management: columns the page writes that the first import did not have, and the Sent body header Home uses.
ALTER TABLE email_tracking ADD COLUMN reply_expected TEXT;
ALTER TABLE email_tracking ADD COLUMN subject TEXT;
ALTER TABLE email_tracking ADD COLUMN template TEXT;
ALTER TABLE email_tracking ADD COLUMN attachments TEXT;
ALTER TABLE email_tracking ADD COLUMN sent_by TEXT;
ALTER TABLE email_tracking ADD COLUMN cc TEXT;
ALTER TABLE email_tracking ADD COLUMN bcc TEXT;
ALTER TABLE email_tracking ADD COLUMN resend_of TEXT;
CREATE INDEX email_tracking_key ON email_tracking ("key");

ALTER TABLE sent_emails ADD COLUMN signature_id TEXT;
ALTER TABLE sent_emails ADD COLUMN bcc TEXT;
ALTER TABLE sent_emails ADD COLUMN attachments TEXT;
ALTER TABLE sent_emails ADD COLUMN reply_expected TEXT;
ALTER TABLE sent_emails ADD COLUMN resend_of TEXT;

UPDATE sheet_map SET header = 'Body' WHERE domain = 'tracking' AND sheet = 'Sent' AND header = 'Body HTML';
UPDATE sheet_map SET is_key = 1 WHERE domain = 'tracking' AND sheet = 'Tracking' AND header = 'Key';

INSERT INTO sheet_map (domain, sheet, header, table_name, column_name, position, is_key) VALUES
  ('tracking', 'Tracking', 'Reply Expected', 'email_tracking', 'reply_expected', 18, 0),
  ('tracking', 'Tracking', 'Subject', 'email_tracking', 'subject', 19, 0),
  ('tracking', 'Tracking', 'Template', 'email_tracking', 'template', 20, 0),
  ('tracking', 'Tracking', 'Attachments', 'email_tracking', 'attachments', 21, 0),
  ('tracking', 'Tracking', 'Sent By', 'email_tracking', 'sent_by', 22, 0),
  ('tracking', 'Tracking', 'CC', 'email_tracking', 'cc', 23, 0),
  ('tracking', 'Tracking', 'BCC', 'email_tracking', 'bcc', 24, 0),
  ('tracking', 'Tracking', 'Resend Of', 'email_tracking', 'resend_of', 25, 0),
  ('tracking', 'Sent', 'Signature ID', 'sent_emails', 'signature_id', 11, 0),
  ('tracking', 'Sent', 'BCC', 'sent_emails', 'bcc', 12, 0),
  ('tracking', 'Sent', 'Attachments', 'sent_emails', 'attachments', 13, 0),
  ('tracking', 'Sent', 'Reply Expected', 'sent_emails', 'reply_expected', 14, 0),
  ('tracking', 'Sent', 'Resend Of', 'sent_emails', 'resend_of', 15, 0);
