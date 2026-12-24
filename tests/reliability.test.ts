import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp } from './helpers.ts';
import { openDb } from '../server/db.ts';
import { applyRetention, backup, closeStaleDays, readBackup, restoreBackup } from '../server/maintenance.ts';
import { analytics } from '../server/analytics.ts';
import { getBusiness } from '../server/queue.ts';
import { localParts } from '../server/time.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ql-'));

describe('persistence and recovery', () => {
  it('data survives a server restart', async () => {
    const file = path.join(tmp(), 'q.db');
    const a = await makeApp(file);
    const ws = await a.workspace();
    const t = (await a.call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId })).json;
    await a.app.close();
    const b = await makeApp(file);
    const view = await b.call('GET', `/api/public/t/${t.publicId}`);
    expect(view.json.code).toBe('A-001');
    expect((await b.call('GET', '/api/staff/snapshot', undefined, ws.cookie)).status).toBe(200); // session survives too
    await b.app.close();
  });

  it('backups restore to an identical database (plain and encrypted)', async () => {
    const dir = tmp();
    const t = await makeApp(path.join(dir, 'q.db'));
    const ws = await t.workspace();
    for (let i = 0; i < 5; i++) await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie);
    for (const key of [undefined, 'correct horse battery staple']) {
      const file = await backup(t.db, path.join(dir, 'backups'), key);
      expect(file.endsWith('.enc')).toBe(!!key);
      if (key) expect(() => readBackup(file, 'wrong')).toThrow();
      const restored = path.join(dir, `restored-${key ? 'enc' : 'plain'}.db`);
      fs.writeFileSync(restored, readBackup(file, key));
      const db = openDb(restored);
      expect((db.prepare('SELECT COUNT(*) n FROM tokens').get() as { n: number }).n).toBe(5);
      db.close();
      expect(fs.statSync(file).mode & 0o077).toBe(0); // not readable by other OS users
    }
    // Full restore over the live file after the server stops, then the app starts on it.
    const file = await backup(t.db, path.join(dir, 'backups'), 'k');
    await t.app.close();
    fs.writeFileSync(path.join(dir, 'q.db'), 'corrupted');
    const r = restoreBackup(file, path.join(dir, 'q.db'), 'k');
    expect(r.previous).toMatch(/before-restore/);
    const again = await makeApp(path.join(dir, 'q.db'));
    expect((again.db.prepare('SELECT COUNT(*) n FROM tokens').get() as { n: number }).n).toBe(5);
    await again.app.close();
    expect(() => restoreBackup(r.previous!, path.join(dir, 'q.db'))).toThrow(/Not a SQLite/);
  });

  it('closes yesterday’s leftovers so counters are not blocked', async () => {
    const t = await makeApp();
    const ws = await t.workspace();
    await t.call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    const tok = (await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    await t.call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie);
    t.db.prepare(`UPDATE tokens SET date = '2000-01-01'`).run();
    expect(closeStaleDays(t.db)).toBe(1);
    const row = t.db.prepare('SELECT status, cancelled_by, counter_id FROM tokens WHERE id = ?').get(tok.id) as any;
    expect(row).toEqual({ status: 'cancelled', cancelled_by: 'system', counter_id: null });
    await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie);
    expect((await t.call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie)).json.token).not.toBeNull();
    await t.app.close();
  });

  it('retention anonymises old contact details but keeps statistics', async () => {
    const t = await makeApp();
    const ws = await t.workspace();
    await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId, name: 'Old Patient', phone: '9999999999' }, ws.cookie);
    t.db.prepare('UPDATE tokens SET created_at = created_at - 400 * 86400000').run();
    expect(applyRetention(t.db)).toBe(1);
    const row = t.db.prepare('SELECT customer_name, customer_phone, code FROM tokens').get() as any;
    expect(row).toEqual({ customer_name: null, customer_phone: null, code: 'A-001' });
    await t.app.close();
  });

  it('privacy erase removes a person’s contact details everywhere', async () => {
    const t = await makeApp();
    const ws = await t.workspace();
    await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId, name: 'Asha', phone: '9000011111' }, ws.cookie);
    expect((await t.call('GET', '/api/admin/privacy/search?phone=9000011111', undefined, ws.cookie)).json.tokens).toHaveLength(1);
    expect((await t.call('POST', '/api/admin/privacy/erase', { phone: '9000011111' }, ws.cookie)).json.erased).toBe(1);
    expect((await t.call('GET', '/api/admin/privacy/search?phone=9000011111', undefined, ws.cookie)).json.tokens).toHaveLength(0);
    await t.app.close();
  });
});

describe('analytics', () => {
  it('computes waits and service time from real timestamps only', async () => {
    const t = await makeApp();
    const ws = await t.workspace();
    const empty = analytics(t.db, getBusiness(t.db, ws.businessId)!, '2026-01-01', '2026-01-07');
    expect(empty.summary.total).toBe(0);
    expect(empty.summary.avgWaitMin).toBeNull(); // no fake numbers when there is no data

    const tok = (await t.call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    const base = tok.created_at as number;
    t.db.prepare(`UPDATE tokens SET status='completed', counter_id=?, called_at=?, serving_at=?, completed_at=? WHERE id=?`)
      .run(ws.counterId, base + 12 * 60_000, base + 13 * 60_000, base + 21 * 60_000, tok.id);
    const day = localParts(base, 'Asia/Kolkata').date;
    const a = analytics(t.db, getBusiness(t.db, ws.businessId)!, day, day);
    expect(a.summary.served).toBe(1);
    expect(a.summary.avgWaitMin).toBe(12);
    expect(a.summary.avgServiceMin).toBe(8);
    expect(a.byCounter[0].utilisationPct).toBeCloseTo((8 / 9) * 100);
    await t.app.close();
  });
});
