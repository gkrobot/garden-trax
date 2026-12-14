-- One row per plant: reference info and how often it needs care.
CREATE TABLE plants (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  location         TEXT NOT NULL DEFAULT '',
  light            TEXT NOT NULL DEFAULT '',
  soil             TEXT NOT NULL DEFAULT '',
  pruning          TEXT NOT NULL DEFAULT '',
  notes            TEXT NOT NULL DEFAULT '',
  fert_ratio       TEXT NOT NULL DEFAULT '',
  fert_form        TEXT NOT NULL DEFAULT '',
  fert_strength    TEXT NOT NULL DEFAULT '',
  fert_every_days  INTEGER,  -- NULL = no fertilizing schedule
  water_every_days INTEGER,  -- NULL = no watering schedule
  created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX plants_name_nocase ON plants(name COLLATE NOCASE);

-- Every watering and every fertilizing, tracked separately by kind.
CREATE TABLE care_events (
  id         TEXT PRIMARY KEY,
  plant_id   TEXT NOT NULL REFERENCES plants(id),
  kind       TEXT NOT NULL CHECK (kind IN ('water', 'fertilize')),
  done_on    TEXT NOT NULL,
  notes      TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_events_plant_kind ON care_events(plant_id, kind, done_on);
CREATE INDEX idx_events_date ON care_events(done_on);

-- "Not watering / not fertilizing" windows. kind is independent per row.
-- plant_id NULL means every plant. yearly = 1 repeats the same dates every year.
CREATE TABLE pauses (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('water', 'fertilize')),
  plant_id   TEXT REFERENCES plants(id),
  start_on   TEXT NOT NULL,
  end_on     TEXT NOT NULL,
  yearly     INTEGER NOT NULL DEFAULT 0,
  reason     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_pauses_plant ON pauses(plant_id);

-- One login per person. Each has its own password and authenticator secret.
-- Accounts are created with scripts/new-account.mjs.
CREATE TABLE accounts (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  totp_secret   TEXT NOT NULL,
  last_counter  INTEGER NOT NULL DEFAULT -1,
  created_at    TEXT NOT NULL
);
