import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';

export type DB = Database.Database;

// Append-only. Each entry runs once, in order, tracked by PRAGMA user_version.
const migrations: string[] = [
  `
  CREATE TABLE businesses (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'clinic',
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    about TEXT NOT NULL DEFAULT '',
    logo TEXT,                       -- small data: URL, stored locally
    timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    settings TEXT NOT NULL DEFAULT '{}',  -- JSON, validated by zod (settings.ts)
    created_at INTEGER NOT NULL
  );

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','receptionist','staff')),
    is_owner INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX users_business ON users(business_id);

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions(user_id);

  CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    prefix TEXT NOT NULL,
    avg_minutes INTEGER NOT NULL DEFAULT 10 CHECK (avg_minutes BETWEEN 1 AND 480),
    walkins INTEGER NOT NULL DEFAULT 1,
    online_join INTEGER NOT NULL DEFAULT 1,
    appointments INTEGER NOT NULL DEFAULT 0,
    slot_minutes INTEGER NOT NULL DEFAULT 15 CHECK (slot_minutes BETWEEN 5 AND 240),
    slot_capacity INTEGER NOT NULL DEFAULT 1 CHECK (slot_capacity BETWEEN 1 AND 50),
    max_queue INTEGER NOT NULL DEFAULT 0,   -- 0 = unlimited
    active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0,
    UNIQUE (business_id, prefix)
  );

  CREATE TABLE counters (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    is_open INTEGER NOT NULL DEFAULT 0,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1,
    UNIQUE (business_id, name)
  );
  CREATE TABLE counter_services (
    counter_id INTEGER NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
    service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    PRIMARY KEY (counter_id, service_id)
  );

  CREATE TABLE operating_hours (
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0 = Sunday
    open_time TEXT,      -- 'HH:MM' business-local; NULL = closed
    close_time TEXT,
    break_start TEXT,
    break_end TEXT,
    PRIMARY KEY (business_id, weekday)
  );

  CREATE TABLE holidays (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    date TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    UNIQUE (business_id, date)
  );

  -- Atomic per-service, per-day token number allocation.
  CREATE TABLE token_sequences (
    business_id INTEGER NOT NULL,
    service_id INTEGER NOT NULL,
    date TEXT NOT NULL,
    last_number INTEGER NOT NULL,
    PRIMARY KEY (business_id, service_id, date)
  );

  CREATE TABLE appointments (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    service_id INTEGER NOT NULL REFERENCES services(id),
    public_id TEXT NOT NULL UNIQUE,
    date TEXT NOT NULL,
    slot TEXT NOT NULL,            -- 'HH:MM' business-local
    slot_at INTEGER NOT NULL,      -- epoch ms of slot start
    status TEXT NOT NULL CHECK (status IN ('booked','checked_in','completed','cancelled','no_show')),
    customer_name TEXT,
    customer_phone TEXT,
    note TEXT,
    source TEXT NOT NULL DEFAULT 'online',
    token_id INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX appt_slot ON appointments(business_id, service_id, date, slot, status);
  CREATE INDEX appt_date ON appointments(business_id, date);

  CREATE TABLE tokens (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    service_id INTEGER NOT NULL REFERENCES services(id),
    public_id TEXT NOT NULL UNIQUE,
    date TEXT NOT NULL,
    number INTEGER NOT NULL,
    code TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('waiting','called','serving','completed','skipped','cancelled','no_show')),
    source TEXT NOT NULL CHECK (source IN ('walkin','online','appointment')),
    priority INTEGER NOT NULL DEFAULT 0,
    priority_reason TEXT,
    queue_at INTEGER NOT NULL,     -- ordering timestamp (see queue.ts)
    appointment_id INTEGER REFERENCES appointments(id),
    counter_id INTEGER REFERENCES counters(id) ON DELETE SET NULL,
    served_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    customer_name TEXT,
    customer_phone TEXT,
    notes TEXT,                    -- operational notes only, never clinical
    call_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    called_at INTEGER,
    serving_at INTEGER,
    completed_at INTEGER,
    closed_at INTEGER,             -- cancelled / no_show time
    cancelled_by TEXT,             -- 'customer' | 'staff'
    UNIQUE (business_id, service_id, date, number)
  );
  CREATE INDEX tokens_queue ON tokens(business_id, date, status, service_id);
  CREATE INDEX tokens_created ON tokens(business_id, created_at);
  -- A counter can actively hold at most one token.
  CREATE UNIQUE INDEX tokens_one_active_per_counter ON tokens(counter_id) WHERE status IN ('called','serving');

  -- Queue events + audit log in one append-only table.
  CREATE TABLE events (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    actor_type TEXT NOT NULL CHECK (actor_type IN ('user','customer','system')),
    actor_id INTEGER,
    action TEXT NOT NULL,
    token_id INTEGER,
    appointment_id INTEGER,
    from_status TEXT,
    to_status TEXT,
    detail TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX events_business ON events(business_id, created_at);
  CREATE INDEX events_token ON events(token_id);

  CREATE TABLE documents (
    id INTEGER PRIMARY KEY,
    business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    chars INTEGER NOT NULL,
    embed_model TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE doc_chunks (
    id INTEGER PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    business_id INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    text TEXT NOT NULL,
    embedding BLOB            -- Float32Array bytes
  );
  CREATE INDEX chunks_business ON doc_chunks(business_id);
  `,
];

export function openDb(file: string): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < migrations.length; v++) {
    db.transaction(() => {
      db.exec(migrations[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}
