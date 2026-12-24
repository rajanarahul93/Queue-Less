import { afterEach, describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeApp } from './helpers.ts';
import { createToken } from '../server/queue.ts';
import { openDb } from '../server/db.ts';

let close: (() => Promise<void>) | null = null;
afterEach(async () => { await close?.(); close = null; });
async function setup() {
  const t = await makeApp();
  close = () => t.app.close();
  const ws = await t.workspace();
  return { ...t, ws };
}

describe('token generation', () => {
  it('numbers tokens sequentially per service and day', async () => {
    const { call, ws } = await setup();
    const codes = [];
    for (let i = 0; i < 3; i++) codes.push((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId })).json.code);
    expect(codes).toEqual(['A-001', 'A-002', 'A-003']);
  });

  it('separate processes joining the same database never get duplicate numbers', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ql-'));
    const file = path.join(dir, 'q.db');
    const t = await makeApp(file);
    const ws = await t.workspace();
    await t.app.close();
    const PROCS = 4, EACH = 40;
    const worker = path.resolve('tests/join-worker.ts');
    const tsx = path.resolve('node_modules/.bin/tsx');
    await Promise.all(Array.from({ length: PROCS }, () => new Promise<void>((res, rej) => {
      const p = spawn(tsx, [worker, file, String(ws.businessId), String(ws.serviceId), String(EACH)], { stdio: 'inherit' });
      p.on('exit', (code) => (code === 0 ? res() : rej(new Error(`worker exited ${code}`))));
    })));
    const db = openDb(file);
    const nums = (db.prepare('SELECT number FROM tokens ORDER BY number').all() as { number: number }[]).map((r) => r.number);
    db.close();
    expect(nums.length).toBe(PROCS * EACH);
    expect(nums).toEqual(Array.from({ length: PROCS * EACH }, (_, i) => i + 1));
  }, 60_000);

  it('enforces the per-service queue limit', async () => {
    const { call, ws } = await setup();
    const cfg = (await call('GET', '/api/admin/config', undefined, ws.cookie)).json;
    const s = cfg.services[0];
    await call('PUT', `/api/admin/services/${s.id}`, { ...s, walkins: true, online_join: true, appointments: true, active: true, max_queue: 2 }, ws.cookie);
    expect((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: s.id })).status).toBe(200);
    expect((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: s.id })).status).toBe(200);
    const third = await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: s.id });
    expect(third.status).toBe(409);
    expect(third.json.code).toBe('queue_full');
  });

  it('rejects online joins when closed', async () => {
    const { call, ws } = await setup();
    await call('PUT', '/api/admin/hours', Array.from({ length: 7 }, (_, weekday) => ({ weekday, open_time: null, close_time: null, break_start: null, break_end: null })), ws.cookie);
    const r = await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId });
    expect(r.json.code).toBe('closed');
    // Reception can still issue walk-in tokens.
    expect((await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).status).toBe(200);
  });
});

describe('state machine', () => {
  it('walks the happy path and records every step in the audit log', async () => {
    const { call, ws } = await setup();
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    const t = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId, name: 'Ravi' }, ws.cookie)).json;
    const next = (await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie)).json.token;
    expect(next.id).toBe(t.id);
    expect(next.status).toBe('called');
    expect((await call('POST', `/api/staff/tokens/${t.id}/recall`, {}, ws.cookie)).json.call_count).toBe(2);
    expect((await call('POST', `/api/staff/tokens/${t.id}/start`, {}, ws.cookie)).json.status).toBe('serving');
    const done = (await call('POST', `/api/staff/tokens/${t.id}/complete`, { notes: 'Collect report Friday' }, ws.cookie)).json;
    expect(done.status).toBe('completed');
    const audit = (await call('GET', `/api/admin/audit?tokenId=${t.id}`, undefined, ws.cookie)).json.map((e: any) => e.action).reverse();
    expect(audit).toEqual(['token.create', 'token.call', 'token.recall', 'token.start', 'token.complete']);
  });

  it('rejects invalid transitions', async () => {
    const { call, ws } = await setup();
    const t = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    expect((await call('POST', `/api/staff/tokens/${t.id}/complete`, {}, ws.cookie)).json.code).toBe('invalid_transition');
    expect((await call('POST', `/api/staff/tokens/${t.id}/start`, {}, ws.cookie)).json.code).toBe('invalid_transition');
    await call('POST', `/api/staff/tokens/${t.id}/cancel`, {}, ws.cookie);
    expect((await call('POST', `/api/staff/tokens/${t.id}/requeue`, {}, ws.cookie)).json.code).toBe('invalid_transition');
    expect((await call('POST', `/api/staff/tokens/${t.id}/bogus`, {}, ws.cookie)).status).toBe(400);
  });

  it('skip → requeue puts the token at the back; no-show closes it', async () => {
    const { call, ws } = await setup();
    const a = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    const b = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    await call('POST', `/api/staff/tokens/${a.id}/skip`, {}, ws.cookie);
    await new Promise((r) => setTimeout(r, 5));
    await call('POST', `/api/staff/tokens/${a.id}/requeue`, {}, ws.cookie);
    const snap = (await call('GET', '/api/staff/snapshot', undefined, ws.cookie)).json;
    expect(snap.tokens.filter((t: any) => t.status === 'waiting').map((t: any) => t.id)).toEqual([b.id, a.id]);
    await call('POST', `/api/staff/tokens/${a.id}/no_show`, {}, ws.cookie);
    expect((await call('GET', '/api/staff/snapshot', undefined, ws.cookie)).json.stats.noShow).toBe(1);
  });
});

describe('ordering and priority', () => {
  it('priority needs a configured category and a reason, then goes first', async () => {
    const { call, ws } = await setup();
    const a = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    const b = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    expect((await call('POST', `/api/staff/tokens/${b.id}/prioritize`, { priorityKey: 'senior' }, ws.cookie)).json.code).toBe('reason_required');
    expect((await call('POST', `/api/staff/tokens/${b.id}/prioritize`, { priorityKey: 'vip', reason: 'x' }, ws.cookie)).status).toBe(400);
    await call('POST', `/api/staff/tokens/${b.id}/prioritize`, { priorityKey: 'senior', reason: 'Age 78' }, ws.cookie);
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    expect((await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie)).json.token.id).toBe(b.id);
    expect(a.id).toBeLessThan(b.id);
  });

  it('customers cannot set priority', async () => {
    const { db, ws } = await setup();
    expect(() => createToken(db, { businessId: ws.businessId, serviceId: ws.serviceId, source: 'online', priorityKey: 'urgent', actor: { type: 'customer' } })).toThrow(/staff/);
  });

  it('staff role cannot prioritise or cancel', async () => {
    const { call, ws, user } = await setup();
    const staff = await user(ws.cookie, 'staff');
    const t = (await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie)).json;
    expect((await call('POST', `/api/staff/tokens/${t.id}/prioritize`, { priorityKey: 'senior', reason: 'x' }, staff)).status).toBe(403);
    expect((await call('POST', `/api/staff/tokens/${t.id}/cancel`, {}, staff)).status).toBe(403);
    expect((await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, staff)).status).toBe(403);
  });
});

describe('counters', () => {
  it('a counter holds one active token; two counters never call the same token', async () => {
    const { call, ws } = await setup();
    const c2 = (await call('POST', '/api/admin/counters', { name: 'Room 2', serviceIds: [ws.serviceId] }, ws.cookie)).json.id;
    for (const c of [ws.counterId, c2]) await call('POST', `/api/staff/counters/${c}/open`, { open: true }, ws.cookie);
    for (let i = 0; i < 3; i++) await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie);
    const [r1, r2] = await Promise.all([
      call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie),
      call('POST', `/api/staff/counters/${c2}/next`, {}, ws.cookie),
    ]);
    expect(r1.json.token.id).not.toBe(r2.json.token.id);
    const busy = await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie);
    expect(busy.json.code).toBe('counter_busy');
    // transferring a called token to a busy counter fails; to a free one works
    const c3 = (await call('POST', '/api/admin/counters', { name: 'Room 3', serviceIds: [ws.serviceId] }, ws.cookie)).json.id;
    expect((await call('POST', `/api/staff/tokens/${r1.json.token.id}/transfer`, { counterId: c2 }, ws.cookie)).json.code).toBe('counter_busy');
    const moved = (await call('POST', `/api/staff/tokens/${r1.json.token.id}/transfer`, { counterId: c3 }, ws.cookie)).json;
    expect(moved.counter_id).toBe(c3);
  });

  it('a counter only calls services assigned to it', async () => {
    const { call, ws } = await setup();
    const cfg = (await call('GET', '/api/admin/config', undefined, ws.cookie)).json;
    const lab = (await call('POST', '/api/admin/services', { ...cfg.services[0], name: 'Blood test', prefix: 'L', walkins: true, online_join: true, appointments: false, active: true }, ws.cookie)).json.id;
    await call('POST', '/api/staff/tokens', { serviceId: lab }, ws.cookie);
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    expect((await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie)).json.token).toBeNull();
  });
});

describe('waiting estimate', () => {
  it('shows people ahead and an estimate on the public token page', async () => {
    const { call, ws } = await setup();
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    for (let i = 0; i < 3; i++) await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, ws.cookie);
    const mine = (await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId })).json;
    const view = (await call('GET', `/api/public/t/${mine.publicId}`)).json;
    expect(view.ahead).toBe(3);
    expect(view.estimateMin).toBe(30); // 3 ahead × 10 min configured, one idle counter
  });
});
