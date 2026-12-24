import { buildApp } from '../server/app.ts';

export const ALL_DAY = Array.from({ length: 7 }, (_, weekday) => ({ weekday, open_time: '00:00', close_time: '23:59', break_start: null, break_end: null }));

export async function makeApp(dbFile = ':memory:', extra: Record<string, unknown> = {}) {
  const built = await buildApp({ dbFile, allowSignup: true, ...extra });
  const { app } = built;

  async function call(method: string, url: string, body?: unknown, cookie?: string) {
    const res = await app.inject({ method: method as 'GET', url, payload: body as object, headers: cookie ? { cookie } : {} });
    let json: any = null;
    try { json = res.json(); } catch { /* csv etc */ }
    return { status: res.statusCode, json, body: res.body, headers: res.headers };
  }

  /** Creates a workspace open 24h with one service + counter; returns admin cookie and ids. */
  async function workspace(name = 'Test Clinic', email = `owner-${Math.random().toString(36).slice(2)}@x.test`) {
    const res = await app.inject({ method: 'POST', url: '/api/auth/setup', payload: { business: { name, timezone: 'Asia/Kolkata' }, owner: { name: 'Owner', email, password: 'password123' } } });
    if (res.statusCode !== 200) throw new Error(res.body);
    const cookie = String(res.headers['set-cookie']).split(';')[0];
    const slug = res.json().slug as string;
    await call('PUT', '/api/admin/hours', ALL_DAY, cookie);
    const cfg = (await call('GET', '/api/admin/config', undefined, cookie)).json;
    // Most tests join anonymously; the required-by-default rule has its own test.
    built.db.prepare('UPDATE businesses SET settings = ? WHERE id = ?').run(JSON.stringify({ requireName: false, requirePhone: false }), cfg.business.id);
    return { cookie, slug, email, serviceId: cfg.services[0].id as number, counterId: cfg.counters[0].id as number, businessId: cfg.business.id as number };
  }

  async function user(adminCookie: string, role: string) {
    const email = `${role}-${Math.random().toString(36).slice(2)}@x.test`;
    await call('POST', '/api/admin/users', { name: role, email, role, password: 'password123' }, adminCookie);
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password: 'password123' } });
    return String(res.headers['set-cookie']).split(';')[0];
  }

  return { ...built, call, workspace, user };
}
