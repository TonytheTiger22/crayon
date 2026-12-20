// The archive's database schema. There is deliberately no table or column for a
// child: no names, ages, birthdays or schools. Folders are labels the parent types.
// The same statements are in schema-app.sql for reference.

export const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free',
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL,
    device TEXT,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    expires_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS sessions_account ON sessions(account_id)`,
  `CREATE TABLE IF NOT EXISTS login_codes (
    id TEXT PRIMARY KEY,
    email_hash TEXT NOT NULL,
    purpose TEXT NOT NULL,
    account_id TEXT,
    new_email TEXT,
    code_hash TEXT NOT NULL,
    binding_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS login_codes_email ON login_codes(email_hash, created_at)`,
  `CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    name TEXT NOT NULL,
    colour TEXT NOT NULL DEFAULT 'sun',
    created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS folders_account ON folders(account_id)`,
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS events_account_name ON events(account_id, name COLLATE NOCASE)`,
  `CREATE TABLE IF NOT EXISTS drawings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    folder_id TEXT,
    event_id TEXT,
    name TEXT NOT NULL,
    drawn_on TEXT,
    source TEXT NOT NULL DEFAULT 'web',
    width INTEGER,
    height INTEGER,
    bytes INTEGER NOT NULL,
    preview_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS drawings_account ON drawings(account_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS drawings_hash ON drawings(account_id, sha256)`,
];

let ready = false;

// Creates the tables on first use in each isolate, so no manual setup is needed.
export async function ensureSchema(db) {
  if (ready) return;
  await db.batch(STATEMENTS.map((s) => db.prepare(s)));
  ready = true;
}
