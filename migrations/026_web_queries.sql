-- Website contact-form emails read from the mailbox and forwarded to the committee. message_id stops one being forwarded twice.
CREATE TABLE web_queries (
  _id INTEGER PRIMARY KEY,
  batch_key TEXT,
  received TEXT,
  reply_to TEXT,
  subject TEXT,
  body TEXT,
  message_id TEXT UNIQUE,
  forwarded_to TEXT
);
