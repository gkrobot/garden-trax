-- First-time setup of a login from the sign-in page (no terminal needed).
--
-- 1. In the D1 Console, allow a username with a one-time setup code you make up (12+ characters):
--      INSERT INTO allowed_usernames (username, setup_code) VALUES ('cici', 'a-long-one-time-code');
-- 2. On the sign-in page, tap "First time? Set up your login" and enter that username and code,
--    choose a password, add the authenticator key to your app, and confirm with its first code.
--
-- Only usernames listed here can create a login; there is no open sign-up.
-- An approval is good for 24 hours and works once: the row is deleted when the login is created.
-- To approve someone again, delete their row and insert a new one.
CREATE TABLE allowed_usernames (
  username   TEXT PRIMARY KEY,
  setup_code TEXT NOT NULL CHECK (length(setup_code) >= 12),
  created_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

-- A setup in progress, held until the authenticator code is confirmed.
CREATE TABLE setup_pending (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  totp_secret   TEXT NOT NULL,
  expires_at    INTEGER NOT NULL
);
