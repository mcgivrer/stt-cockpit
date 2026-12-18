import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user','superviseur','admin')),
    password_hash TEXT,
    status TEXT NOT NULL DEFAULT 'actif',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE personas (
    id TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active',
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE enrollments (
    token_hash TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users(id),
    label TEXT,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );
  CREATE TABLE machines (
    uuid TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    os TEXT, arch TEXT, version TEXT,
    labels TEXT NOT NULL DEFAULT '[]',
    harnesses TEXT NOT NULL DEFAULT '[]',
    owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    reserved INTEGER NOT NULL DEFAULT 0,
    slots INTEGER NOT NULL DEFAULT 1,
    last_seen INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE threads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    persona_id TEXT,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id),
    persona_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    machine_uuid TEXT,
    provider TEXT NOT NULL,
    model TEXT,
    effort TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','done','error','cancelled')),
    session_id TEXT,
    prompt TEXT NOT NULL,
    text TEXT,
    usage TEXT,
    cost_usd REAL,
    wall_ms INTEGER,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    ended_at INTEGER
  );
  CREATE INDEX runs_status ON runs(status);
  CREATE INDEX runs_day ON runs(created_at);
  CREATE TABLE run_events (
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    data TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (run_id, seq)
  );
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
    from_kind TEXT NOT NULL CHECK (from_kind IN ('user','persona','system')),
    from_id TEXT,
    text TEXT NOT NULL,
    run_id TEXT,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX messages_thread ON messages(thread_id, created_at);
  CREATE TABLE persona_sessions (
    persona_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    provider TEXT NOT NULL,
    session_id TEXT NOT NULL,
    PRIMARY KEY (persona_id, user_id, version, provider)
  );
  `,
  // 2 : une session de CLI vit sur le disque de la machine qui l'a créée. On la note pour y renvoyer les tours suivants.
  `
  ALTER TABLE persona_sessions ADD COLUMN machine_uuid TEXT;
  `,
];

export function openDb(file: string): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const current = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return db;
}

export const now = (): number => Date.now();
export const json = (v: unknown): string => JSON.stringify(v);
export const parse = <T>(s: string | null | undefined, fallback: T): T => {
  if (!s) return fallback;
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};
