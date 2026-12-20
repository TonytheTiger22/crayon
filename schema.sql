CREATE TABLE IF NOT EXISTS signups (
  email      TEXT PRIMARY KEY,
  name       TEXT,
  role       TEXT,
  country    TEXT,
  interests  TEXT,
  source     TEXT,
  created_at TEXT NOT NULL
);
