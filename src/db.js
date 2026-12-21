// The archive's database schema. There is deliberately no table or column for a
// child: no names, ages, birthdays or schools. Folders are labels the parent types.
// The same statements are in schema-app.sql for reference.

export const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'free',
    plan_until TEXT,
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
  // Admin: settings changed from the admin page, admin sessions, failed logins, and a log of admin actions.
  // Coupons give a plan for free, for a number of days or for good.
  `CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    plan TEXT NOT NULL,
    days INTEGER,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    note TEXT,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS coupon_redemptions (
    code TEXT NOT NULL,
    account_id TEXT NOT NULL,
    redeemed_at TEXT NOT NULL,
    PRIMARY KEY (code, account_id))`,
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS admin_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS admin_attempts (
    ip_hash TEXT NOT NULL,
    created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS admin_attempts_ip ON admin_attempts(ip_hash, created_at)`,
  `CREATE TABLE IF NOT EXISTS admin_audit (
    id TEXT PRIMARY KEY,
    action TEXT NOT NULL,
    target TEXT,
    detail TEXT,
    created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS login_links (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at TEXT NOT NULL)`,
  // Family sharing: the owner's collection is shared with these email addresses. Each address
  // can be in one family; when it signs in it sees and adds to the owner's collection.
  `CREATE TABLE IF NOT EXISTS family_members (
    email TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    invited_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS family_members_owner ON family_members(owner_id)`,
  `CREATE TABLE IF NOT EXISTS visits_daily (
    day TEXT PRIMARY KEY,
    visitors INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS visit_hashes (
    day TEXT NOT NULL,
    hash TEXT NOT NULL,
    PRIMARY KEY (day, hash))`,
  `CREATE TABLE IF NOT EXISTS visits_country (
    day TEXT NOT NULL,
    country TEXT NOT NULL,
    visitors INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, country))`,
  // Visitors who arrived from an ad or a tagged link (utm_source, or Facebook's fbclid).
  `CREATE TABLE IF NOT EXISTS visits_source (
    day TEXT NOT NULL,
    source TEXT NOT NULL,
    campaign TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    visitors INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, source, campaign, content))`,
];

// A setting saved from the admin page wins over the value in wrangler.jsonc.
export async function getSetting(env, key, fallback) {
  const row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?1').bind(key).first();
  return row ? row.value : fallback;
}

let ready = false;

// Creates the tables on first use in each isolate, so no manual setup is needed.
export async function ensureSchema(db) {
  if (ready) return;
  await db.batch(STATEMENTS.map((s) => db.prepare(s)));
  // Columns added after the first release of a table.
  await db.prepare('ALTER TABLE accounts ADD COLUMN plan_until TEXT').run().catch(() => {});
  // Where the account came from (UTM tags or referring site), set once when it is created.
  for (const col of ['source', 'medium', 'campaign', 'content']) {
    await db.prepare(`ALTER TABLE accounts ADD COLUMN ${col} TEXT`).run().catch(() => {});
  }
  await db.prepare('ALTER TABLE login_links ADD COLUMN source TEXT').run().catch(() => {});
  ready = true;
}
