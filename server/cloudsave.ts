// For hosts with no lasting disk (Render's free plan): keeps the SQLite database in Postgres (Supabase).
// On boot it loads the last saved copy; while running it saves a copy a few seconds after any change.
// shortcut: whole-database snapshots suit one clinic server (a few MB) and can lose the last ~5 s if the process
// crashes. If the data grows past ~100 MB or more than one server must write, move the queries to Postgres tables.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import pg from 'pg';
import type { DB } from './db.ts';

// Own schema, row-level security on and no policies: Supabase's public data API cannot read it.
const SCHEMA = `
  CREATE SCHEMA IF NOT EXISTS queueless;
  CREATE TABLE IF NOT EXISTS queueless.snapshots (
    name text PRIMARY KEY, saved_at timestamptz NOT NULL DEFAULT now(), bytes integer NOT NULL, data bytea NOT NULL);
  ALTER TABLE queueless.snapshots ENABLE ROW LEVEL SECURITY;`;

export function cloudPool(url: string) {
  // TLS always; certificate checked when QL_DB_CA holds the provider's CA (Supabase: Database settings → SSL).
  // A `sslmode` in the URL wins over this (e.g. sslmode=disable for a local test database).
  const ca = process.env.QL_DB_CA;
  return new pg.Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15_000, ssl: ca ? { ca } : { rejectUnauthorized: false } });
}

/** Writes the saved copy to `file`. Returns false when nothing has been saved yet. Throws if Postgres is unreachable. */
export async function loadSnapshot(pool: pg.Pool, file: string) {
  await pool.query(SCHEMA);
  const r = await pool.query<{ data: Buffer }>(`SELECT data FROM queueless.snapshots WHERE name = 'latest'`);
  if (!r.rows[0]) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const f of [`${file}-wal`, `${file}-shm`]) fs.rmSync(f, { force: true });
  fs.writeFileSync(file, zlib.gunzipSync(r.rows[0].data));
  return true;
}

/** Saves 'latest' plus one copy per day (kept 14 days) whenever the database changed. */
export function startSaving(db: DB, pool: pg.Pool, log: { error: (e: unknown, msg: string) => void }, everyMs = 5000) {
  let saved = -1;
  let running: Promise<void> | null = null;
  const changes = () => (db.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
  const save = () => running ??= (async () => {
    const n = changes();
    if (n === saved) return;
    try {
      const data = zlib.gzipSync(db.serialize());
      await pool.query(`INSERT INTO queueless.snapshots (name, bytes, data) VALUES ('latest', $2, $1), ($3, $2, $1)
        ON CONFLICT (name) DO UPDATE SET data = excluded.data, bytes = excluded.bytes, saved_at = now()`,
      [data, data.length, new Date().toISOString().slice(0, 10)]);
      await pool.query(`DELETE FROM queueless.snapshots WHERE name <> 'latest' AND saved_at < now() - interval '14 days'`);
      saved = n;
    } catch (e) { log.error(e, 'saving the database to Postgres failed; will retry'); }
  })().finally(() => { running = null; });
  const timer = setInterval(save, everyMs);
  timer.unref();
  return { flush: async () => { await running; await save(); }, stop: () => clearInterval(timer) };
}
