import { createHash } from "node:crypto";
import Database from "better-sqlite3";

const migrations = [
  {
    version: 1,
    sql: `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT '',
  updatedAt TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS auth_accounts (
  id TEXT PRIMARY KEY,
  issuer TEXT NOT NULL,
  accountId TEXT NOT NULL,
  providerId TEXT NOT NULL,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  accessToken TEXT,
  refreshToken TEXT,
  idToken TEXT,
  accessTokenExpiresAt TEXT,
  refreshTokenExpiresAt TEXT,
  scope TEXT,
  password TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  UNIQUE(issuer, accountId)
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  expiresAt TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  userId TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS auth_verifications (
  id TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_sessions_userId_idx ON auth_sessions(userId);
CREATE INDEX IF NOT EXISTS auth_accounts_userId_idx ON auth_accounts(userId);
CREATE INDEX IF NOT EXISTS auth_verifications_identifier_idx ON auth_verifications(identifier);
CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY,
  expires_at TEXT NOT NULL,
  consumed_by TEXT REFERENCES users(id),
  consumed_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  birth_date TEXT NOT NULL,
  height_cm REAL NOT NULL,
  weight_kg REAL NOT NULL,
  timezone TEXT NOT NULL,
  goal TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS personal_access_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prefix TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);`,
  },
  {
    version: 2,
    sql: `
CREATE TABLE IF NOT EXISTS m1_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  experience TEXT NOT NULL,
  availability_days TEXT NOT NULL,
  session_duration_minutes INTEGER NOT NULL,
  limitations TEXT NOT NULL,
  pain_areas TEXT NOT NULL,
  red_flags TEXT NOT NULL,
  preferences TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS program_versions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_date TEXT NOT NULL,
  engine_version TEXT NOT NULL,
  rule_version TEXT NOT NULL,
  input_json TEXT NOT NULL,
  plan_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, plan_date)
);
CREATE TABLE IF NOT EXISTS daily_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_version_id TEXT NOT NULL REFERENCES program_versions(id),
  plan_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('planned','started','completed','skipped')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, plan_date)
);
CREATE TABLE IF NOT EXISTS workout_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  daily_session_id TEXT NOT NULL REFERENCES daily_sessions(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK(event_type IN ('start','complete','skip')),
  idempotency_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(user_id, idempotency_key)
);`,
  },
  {
    version: 3,
    sql: `ALTER TABLE users ADD COLUMN birth_date TEXT;`,
  },
] as const;

const checksum = (sql: string) =>
  createHash("sha256").update(sql.trim()).digest("hex");

export type GymkoDatabase = Database.Database;

export function openDatabase(filename: string): GymkoDatabase {
  const database = new Database(filename);
  database.pragma("foreign_keys = ON");
  database.pragma("busy_timeout = 5000");
  database.pragma("journal_mode = WAL");

  try {
    database.transaction(() => {
      database.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        checksum TEXT,
        applied_at TEXT NOT NULL
      )`);
      const columns = database
        .prepare("PRAGMA table_info(schema_migrations)")
        .all() as Array<{ name: string }>;
      if (!columns.some(({ name }) => name === "checksum"))
        database.exec("ALTER TABLE schema_migrations ADD COLUMN checksum TEXT");

      for (const migration of migrations) {
        const expected = checksum(migration.sql);
        const applied = database
          .prepare("SELECT checksum FROM schema_migrations WHERE version=?")
          .get(migration.version) as { checksum: string | null } | undefined;
        if (applied) {
          if (applied.checksum === null) {
            database
              .prepare(
                "UPDATE schema_migrations SET checksum=? WHERE version=?",
              )
              .run(expected, migration.version);
          } else if (applied.checksum !== expected) {
            throw new Error(`Migration ${migration.version} checksum mismatch`);
          }
          continue;
        }
        database.exec(migration.sql);
        database
          .prepare(
            "INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,?,?)",
          )
          .run(migration.version, expected, new Date().toISOString());
      }
    })();
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}
