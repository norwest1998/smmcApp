-- Average score request emails (approved / declined). Edit them on the Email Management page.
INSERT OR IGNORE INTO email_templates (template_id, name, recipient_type, visibility, topic, subject_prefix, default_subject, default_cc, default_bcc, scheduled_send, signature, body, created_at, updated_at) VALUES
 ('TMASRA001', 'Average Score Request Approved', 'single', 'private', 'results', 'FYI', 'Average Score Request - #{missedEvent}', '', '', 'now', 'TMUQJWSNDGMAC',
  '<p>Hi #{member},</p><p><br></p><p>Your average score request has been <b>approved</b>.</p><p><br></p><p>Missed event: <b>#{missedEvent}</b> on <b>#{eventDate}</b></p><p><br></p><p>Congratulations on your <b>#{place}</b> place in the <b>#{attendedEvent}</b>!</p><p><br></p><p>We confirmed your entry in the published results. Your average score will be applied.</p><p><br></p>',
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 ('TMASRD001', 'Average Score Request Declined', 'single', 'private', 'results', 'FYI', 'Average Score Request - #{missedEvent}', '', '', 'now', 'TMUQJWSNDGMAC',
  '<p>Hi #{member},</p><p><br></p><p>Your average score request has been <b>declined</b>.</p><p><br></p><p>Missed event: <b>#{missedEvent}</b> on <b>#{eventDate}</b></p><p>External Event: <b>#{attendedEvent}</b></p><p><br></p><p>We could not find you in the published results for that event. If you believe this is an error, please reply with details.</p><p><br></p>',
  strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));
