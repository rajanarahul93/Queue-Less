// Runs only with QL_TEST_PG_URL, e.g. a throwaway local Postgres:
//   docker run -d --rm -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:16
//   QL_TEST_PG_URL='postgresql://postgres:test@localhost:55432/postgres?sslmode=disable' npx vitest run tests/cloudsave.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';
import { cloudPool, loadSnapshot, startSaving } from '../server/cloudsave.ts';
import { openDb } from '../server/db.ts';

const url = process.env.QL_TEST_PG_URL;
test.skipIf(!url)('the database survives a fresh disk via Postgres', async () => {
  const pool = cloudPool(url!);
  await pool.query('DROP SCHEMA IF EXISTS queueless CASCADE');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-cloud-'));
  const file = path.join(dir, 'a.db');
  expect(await loadSnapshot(pool, file)).toBe(false); // nothing saved yet

  const db = openDb(file);
  db.prepare(`INSERT INTO businesses (slug, name, timezone, created_at) VALUES ('kept-clinic', 'Kept Clinic', 'Asia/Kolkata', 0)`).run();
  const cloud = startSaving(db, pool, { error: (e) => { throw e; } }, 60_000);
  await cloud.flush();
  cloud.stop();

  const fresh = path.join(dir, 'b.db'); // a new disk, as after a Render restart
  expect(await loadSnapshot(pool, fresh)).toBe(true);
  expect(openDb(fresh).prepare(`SELECT name FROM businesses WHERE slug = 'kept-clinic'`).get()).toEqual({ name: 'Kept Clinic' });
  const rows = (await pool.query(`SELECT name FROM queueless.snapshots ORDER BY name`)).rows.map((r) => r.name);
  expect(rows).toEqual([new Date().toISOString().slice(0, 10), 'latest']);
  await pool.end();
});
