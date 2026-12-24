import { afterEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.ts';

let close: (() => Promise<void>) | null = null;
afterEach(async () => { await close?.(); close = null; });
async function setup() {
  const t = await makeApp();
  close = () => t.app.close();
  return t;
}

describe('access control', () => {
  it('staff and admin routes require a session', async () => {
    const { call } = await setup();
    for (const url of ['/api/staff/snapshot', '/api/admin/config', '/api/admin/analytics', '/api/admin/audit', '/api/auth/me']) {
      expect((await call('GET', url)).status).toBe(401);
    }
  });

  it('roles are enforced', async () => {
    const { call, workspace, user } = await setup();
    const ws = await workspace();
    const rec = await user(ws.cookie, 'receptionist');
    const staff = await user(ws.cookie, 'staff');
    expect((await call('GET', '/api/staff/snapshot', undefined, staff)).status).toBe(200);
    expect((await call('GET', '/api/admin/config', undefined, rec)).status).toBe(403);
    expect((await call('GET', '/api/admin/analytics', undefined, rec)).status).toBe(403);
    expect((await call('POST', '/api/admin/users', { name: 'x', email: 'e@x.test', role: 'admin', password: 'password123' }, rec)).status).toBe(403);
    expect((await call('POST', '/api/staff/appointments', {}, staff)).status).toBe(403);
    expect((await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId }, rec)).status).toBe(200);
  });

  it('a second workspace cannot be created unless signup is enabled', async () => {
    const t = await makeApp(':memory:', { allowSignup: false });
    close = () => t.app.close();
    await t.workspace();
    const r = await t.call('POST', '/api/auth/setup', { business: { name: 'Other' }, owner: { name: 'x', email: 'x@x.test', password: 'password123' } });
    expect(r.status).toBe(403);
  });

  it('wrong passwords are rejected and logins are rate limited', async () => {
    const { call, workspace } = await setup();
    const ws = await workspace();
    expect((await call('POST', '/api/auth/login', { email: ws.email, password: 'nope' })).status).toBe(401);
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call('POST', '/api/auth/login', { email: ws.email, password: 'nope' })).status;
    expect(last).toBe(429);
  });

  it('deactivated users lose their session', async () => {
    const { call, workspace, user } = await setup();
    const ws = await workspace();
    const staff = await user(ws.cookie, 'staff');
    const users = (await call('GET', '/api/admin/config', undefined, ws.cookie)).json.users;
    const s = users.find((u: any) => u.role === 'staff');
    await call('PUT', `/api/admin/users/${s.id}`, { name: s.name, role: 'staff', active: false }, ws.cookie);
    expect((await call('GET', '/api/staff/snapshot', undefined, staff)).status).toBe(401);
  });
});

describe('tenant isolation', () => {
  it('one business cannot see or change another business', async () => {
    const { call, workspace } = await setup();
    const a = await workspace('Clinic A');
    const b = await workspace('Clinic B');
    const tokenA = (await call('POST', '/api/staff/tokens', { serviceId: a.serviceId, name: 'Secret' }, a.cookie)).json;
    expect((await call('POST', `/api/staff/tokens/${tokenA.id}/cancel`, {}, b.cookie)).status).toBe(404);
    expect((await call('PATCH', `/api/staff/tokens/${tokenA.id}`, { name: 'x' }, b.cookie)).status).toBe(404);
    expect((await call('POST', '/api/staff/tokens', { serviceId: a.serviceId }, b.cookie)).status).toBe(404);
    expect((await call('POST', `/api/staff/counters/${a.counterId}/next`, {}, b.cookie)).status).toBe(404);
    expect((await call('POST', '/api/admin/counters', { name: 'X', serviceIds: [a.serviceId] }, b.cookie)).status).toBe(404);
    const snapB = (await call('GET', '/api/staff/snapshot', undefined, b.cookie)).json;
    expect(snapB.tokens).toHaveLength(0);
  });
});

describe('public exposure', () => {
  it('public endpoints never return names or phone numbers', async () => {
    const { call, workspace } = await setup();
    const ws = await workspace();
    const t = (await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId, name: 'Lakshmi Iyer', phone: '+91 98765 43210' })).json;
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie);
    const bodies = [
      (await call('GET', `/api/public/t/${t.publicId}`)).body,
      (await call('GET', `/api/public/b/${ws.slug}`)).body,
      (await call('GET', `/api/public/b/${ws.slug}/display`)).body,
      (await call('GET', `/api/public/search?q=Test`)).body,
    ];
    for (const body of bodies) {
      expect(body).not.toContain('Lakshmi');
      expect(body).not.toContain('98765');
      expect(body).not.toContain('owner');
    }
  });

  it('validates input', async () => {
    const { call, workspace } = await setup();
    const ws = await workspace();
    expect((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: 'abc' })).status).toBe(400);
    expect((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId, phone: 'call me' })).json.code).toBe('invalid_phone');
    expect((await call('POST', `/api/public/b/${ws.slug}/join`, { serviceId: ws.serviceId, name: 'x'.repeat(500) })).status).toBe(400);
    expect((await call('PUT', '/api/admin/hours', [{ weekday: 9 }], ws.cookie)).status).toBe(400);
    const cfg = (await call('GET', '/api/admin/config', undefined, ws.cookie)).json;
    const badLogo = { ...cfg.business, logo: 'data:image/svg+xml;base64,PHN2Zz4=' };
    expect((await call('PUT', '/api/admin/business', badLogo, ws.cookie)).status).toBe(400);
  });

  it('CSV export neutralises spreadsheet formulas', async () => {
    const { call, workspace } = await setup();
    const ws = await workspace();
    await call('POST', '/api/staff/tokens', { serviceId: ws.serviceId, name: '=HYPERLINK("http://evil")' }, ws.cookie);
    const csv = (await call('GET', '/api/admin/export/tokens.csv?contact=1', undefined, ws.cookie)).body;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });

  it('sets security headers', async () => {
    const { call } = await setup();
    const r = await call('GET', '/api/health');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
  });
});

describe('setup key', () => {
  it('a public server cannot be claimed without QL_SETUP_KEY', async () => {
    process.env.QL_SETUP_KEY = 'correct-horse-battery';
    try {
      const { call } = await setup();
      const body = (setupKey?: string) => ({ business: { name: 'Claim Test' }, owner: { name: 'O', email: 'o@x.test', password: 'password123' }, setupKey });
      expect((await call('GET', '/api/public/setup-status')).json.setupKeyRequired).toBe(true);
      expect((await call('POST', '/api/auth/setup', body())).status).toBe(403);
      expect((await call('POST', '/api/auth/setup', body('wrong'))).status).toBe(403);
      expect((await call('POST', '/api/auth/setup', body('correct-horse-battery'))).status).toBe(200);
    } finally { delete process.env.QL_SETUP_KEY; }
  });
});

describe('patient details', () => {
  it('a new clinic requires name and mobile to join or book online, but not at reception', async () => {
    const { call, app } = await setup();
    const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { business: { name: 'Strict Clinic' }, owner: { name: 'O', email: 'strict@x.test', password: 'password123' } } });
    const cookie = String(res.headers['set-cookie']).split(';')[0];
    const slug = res.json().slug;
    const cfg = (await call('GET', '/api/admin/config', undefined, cookie)).json;
    const serviceId = cfg.services[0].id;
    await call('PUT', '/api/admin/hours', Array.from({ length: 7 }, (_, weekday) => ({ weekday, open_time: '00:00', close_time: '23:59', break_start: null, break_end: null })), cookie);
    expect((await call('POST', `/api/public/b/${slug}/join`, { serviceId, phone: '9000000001' })).json.code).toBe('name_required');
    expect((await call('POST', `/api/public/b/${slug}/join`, { serviceId, name: 'Asha' })).json.code).toBe('phone_required');
    expect((await call('POST', `/api/public/b/${slug}/join`, { serviceId, name: 'Asha', phone: '9000000001' })).status).toBe(200);
    expect((await call('GET', `/api/public/b/${slug}`)).json.policy).toMatchObject({ requireName: true, requirePhone: true });
    expect((await call('POST', '/api/staff/tokens', { serviceId }, cookie)).status).toBe(200); // reception walk-in, no details
  });
});
