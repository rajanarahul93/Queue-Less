import type { FastifyInstance, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { Ctx } from './app.ts';
import {
  COOKIE, can, createSession, destroySession, hashPassword, requirePerm, requireUser, verifyPassword, type Perm,
} from './auth.ts';
import {
  callNext, createToken, getBusiness, getBusinessBySlug, getCounter, getService, getToken, logEvent, transition,
  TRANSITIONS, type Action, type Actor, type Business, type Token,
} from './queue.ts';
import { book, checkIn, getAppointment, listSlots, reschedule, setAppointmentStatus, type Appointment } from './appointments.ts';
import { displayView, publicBusiness, publicToken, staffSnapshot, servicesOf, countersOf, hoursOf } from './views.ts';
import { analytics, toCsv, tokensCsv } from './analytics.ts';
import { backup, listBackups } from './maintenance.ts';
import { addDocument, aiStatus, askDocuments, askOperations } from './ai.ts';
import { parseSettings, settingsSchema } from './settings.ts';
import { addDays, localParts } from './time.ts';
import { bad, forbidden, HttpError, normalizePhone, notFound, rateLimiter } from './util.ts';

// ---- Shared validators ------------------------------------------------------
const id = z.coerce.number().int().positive();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM');
const name = z.string().trim().max(80).optional().nullable();
const phone = z.string().max(30).optional().nullable().transform((p) => normalizePhone(p || null));
const email = z.string().trim().toLowerCase().email().max(120);
const password = z.string().min(8, 'at least 8 characters').max(200);
const validTz = (tz: string) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };
const timezone = z.string().max(60).refine(validTz, 'unknown timezone');
const logo = z.string().max(300_000).regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, 'logo must be a PNG, JPEG or WebP image').nullable().optional();
const P = <T extends z.ZodTypeAny>(schema: T, v: unknown): z.infer<T> => schema.parse(v ?? {});

const actorOf = (req: FastifyRequest): Actor => ({ type: 'user', id: requireUser(req).id });
const bizOf = (ctx: Ctx, req: FastifyRequest) => getBusiness(ctx.db, requireUser(req).business_id)!;
const today = (biz: Business) => localParts(Date.now(), biz.timezone).date;
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_-]+/g, '-').slice(0, 40) || 'business';

const loginLimit = rateLimiter(10, 15 * 60_000);
const publicWriteLimit = rateLimiter(20, 10 * 60_000);
const limitPublic = (req: FastifyRequest) => {
  if (!publicWriteLimit(req.ip)) throw new HttpError(429, 'Too many requests. Please wait a few minutes.', 'rate_limited');
};

const publicAppointment = (ctx: Ctx, biz: Business, a: Appointment) => {
  const svc = getService(ctx.db, biz.id, a.service_id);
  const token = a.token_id ? (ctx.db.prepare('SELECT public_id, code, status FROM tokens WHERE id = ?').get(a.token_id) as Pick<Token, 'public_id' | 'code' | 'status'>) : null;
  const s = parseSettings(biz.settings);
  return {
    publicId: a.public_id, date: a.date, slot: a.slot, slotAt: a.slot_at, status: a.status,
    service: { id: svc.id, name: svc.name }, token: token && { publicId: token.public_id, code: token.code, status: token.status },
    business: { name: biz.name, slug: biz.slug, phone: biz.phone, address: biz.address, logo: biz.logo },
    policy: { cancelCutoffMin: s.cancelCutoffMin, earlyCheckinMin: s.appointmentEarlyCheckinMin, lateGraceMin: s.appointmentLateGraceMin },
    isToday: a.date === today(biz), serverTime: Date.now(),
  };
};

const ACTION_PERM: Record<Action, Perm> = {
  call: 'queue.serve', recall: 'queue.serve', start: 'queue.serve', complete: 'queue.serve', skip: 'queue.serve',
  no_show: 'queue.serve', note: 'queue.serve', cancel: 'queue.manage', requeue: 'queue.manage', transfer: 'queue.manage',
  prioritize: 'queue.prioritize',
};

function seedWorkspace(ctx: Ctx, bizId: number) {
  const db = ctx.db;
  const hours = db.prepare('INSERT INTO operating_hours (business_id, weekday, open_time, close_time, break_start, break_end) VALUES (?,?,?,?,?,?)');
  for (let d = 0; d < 7; d++) d === 0 ? hours.run(bizId, d, null, null, null, null) : hours.run(bizId, d, '09:00', '18:00', '13:00', '14:00');
  const svc = Number(db.prepare(`INSERT INTO services (business_id, name, description, prefix, avg_minutes, appointments) VALUES (?,?,?,?,?,1)`)
    .run(bizId, 'General consultation', '', 'A', 10).lastInsertRowid);
  const counter = Number(db.prepare('INSERT INTO counters (business_id, name) VALUES (?,?)').run(bizId, 'Room 1').lastInsertRowid);
  db.prepare('INSERT INTO counter_services (counter_id, service_id) VALUES (?,?)').run(counter, svc);
}

export function registerRoutes(app: FastifyInstance, ctx: Ctx) {
  const { db } = ctx;
  const signupOpen = () => ctx.opts.allowSignup || (db.prepare('SELECT COUNT(*) n FROM businesses').get() as { n: number }).n === 0;
  const pubBiz = (slug: string) => {
    const b = getBusinessBySlug(db, slug);
    if (!b) throw notFound('Business not found');
    return b;
  };
  const pubToken = (pid: string) => {
    const t = db.prepare('SELECT * FROM tokens WHERE public_id = ?').get(pid) as Token | undefined;
    if (!t) throw notFound('Token not found');
    return { t, biz: getBusiness(db, t.business_id)! };
  };
  const pubAppt = (pid: string) => {
    const a = db.prepare('SELECT * FROM appointments WHERE public_id = ?').get(pid) as Appointment | undefined;
    if (!a) throw notFound('Appointment not found');
    return { a, biz: getBusiness(db, a.business_id)! };
  };
  const calledInfo = (t: Token) => (t.status === 'called' ? { called: { code: t.code, counter: t.counter_id ? getCounter(db, t.business_id, t.counter_id).name : null } } : undefined);

  // ===== Public =====================================================================
  app.get('/api/health', async () => ({ ok: true, time: Date.now() }));
  app.get('/api/public/setup-status', async () => ({
    needsSetup: (db.prepare('SELECT COUNT(*) n FROM businesses').get() as { n: number }).n === 0, signupOpen: signupOpen(),
    setupKeyRequired: !!process.env.QL_SETUP_KEY,
  }));

  app.get('/api/public/search', async (req) => {
    const { q } = P(z.object({ q: z.string().trim().max(80).default('') }), req.query);
    const like = `%${q.replace(/[%_]/g, '')}%`;
    return db.prepare('SELECT slug, name, category, address, logo FROM businesses WHERE name LIKE ? OR address LIKE ? ORDER BY name LIMIT 20').all(like, like);
  });

  app.get('/api/public/b/:slug', async (req) => publicBusiness(db, pubBiz(P(z.object({ slug: z.string() }), req.params).slug)));
  app.get('/api/public/b/:slug/display', async (req) => displayView(db, pubBiz(P(z.object({ slug: z.string() }), req.params).slug)));

  app.get('/api/public/b/:slug/slots', async (req) => {
    const biz = pubBiz(P(z.object({ slug: z.string() }), req.params).slug);
    const q = P(z.object({ serviceId: id, date }), req.query);
    const s = parseSettings(biz.settings);
    if (q.date > addDays(today(biz), s.bookingDaysAhead)) return [];
    return listSlots(db, biz, getService(db, biz.id, q.serviceId), q.date);
  });

  app.post('/api/public/b/:slug/join', async (req) => {
    limitPublic(req);
    const biz = pubBiz(P(z.object({ slug: z.string() }), req.params).slug);
    const b = P(z.object({ serviceId: id, name, phone }), req.body);
    const t = createToken(db, { businessId: biz.id, serviceId: b.serviceId, source: 'online', name: b.name, phone: b.phone, actor: { type: 'customer' } });
    ctx.broadcast(biz.id);
    return { publicId: t.public_id, code: t.code };
  });

  app.get('/api/public/t/:pid', async (req) => {
    const { t, biz } = pubToken(P(z.object({ pid: z.string().max(40) }), req.params).pid);
    return publicToken(db, biz, t);
  });
  app.post('/api/public/t/:pid/cancel', async (req) => {
    limitPublic(req);
    const { t, biz } = pubToken(P(z.object({ pid: z.string().max(40) }), req.params).pid);
    transition(db, { businessId: biz.id, tokenId: t.id, action: 'cancel', actor: { type: 'customer' } });
    ctx.broadcast(biz.id);
    return publicToken(db, biz, getToken(db, biz.id, t.id));
  });

  app.post('/api/public/b/:slug/book', async (req) => {
    limitPublic(req);
    const biz = pubBiz(P(z.object({ slug: z.string() }), req.params).slug);
    const b = P(z.object({ serviceId: id, date, slot: hhmm, name, phone }), req.body);
    const a = book(db, { businessId: biz.id, serviceId: b.serviceId, date: b.date, slot: b.slot, name: b.name, phone: b.phone, actor: { type: 'customer' } });
    ctx.broadcast(biz.id);
    return publicAppointment(ctx, biz, a);
  });
  app.get('/api/public/a/:pid', async (req) => {
    const { a, biz } = pubAppt(P(z.object({ pid: z.string().max(40) }), req.params).pid);
    return publicAppointment(ctx, biz, a);
  });
  app.post('/api/public/a/:pid/:action', async (req) => {
    limitPublic(req);
    const p = P(z.object({ pid: z.string().max(40), action: z.enum(['cancel', 'reschedule', 'checkin']) }), req.params);
    const { a, biz } = pubAppt(p.pid);
    const actor: Actor = { type: 'customer' };
    if (p.action === 'cancel') setAppointmentStatus(db, { businessId: biz.id, id: a.id, action: 'cancel', actor });
    else if (p.action === 'checkin') checkIn(db, { businessId: biz.id, id: a.id, actor });
    else { const b = P(z.object({ date, slot: hhmm }), req.body); reschedule(db, { businessId: biz.id, id: a.id, date: b.date, slot: b.slot, actor }); }
    ctx.broadcast(biz.id);
    return publicAppointment(ctx, biz, getAppointment(db, biz.id, a.id));
  });

  // ===== Auth =======================================================================
  const setCookie = (reply: import('fastify').FastifyReply, req: FastifyRequest, token: string, maxAge: number) =>
    reply.setCookie(COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: req.protocol === 'https', maxAge });

  app.post('/api/auth/setup', async (req, reply) => {
    if (!signupOpen()) throw forbidden('New workspaces can only be created by the server operator (set QL_ALLOW_SIGNUP=1).');
    const b = P(z.object({
      business: z.object({ name: z.string().trim().min(2).max(100), category: z.string().max(40).default('clinic'), timezone: timezone.default('Asia/Kolkata'),
        address: z.string().max(300).default(''), phone: z.string().max(30).default('') }),
      owner: z.object({ name: z.string().trim().min(1).max(80), email, password }),
      setupKey: z.string().max(200).optional(),
    }), req.body);
    // On a public URL, QL_SETUP_KEY stops a stranger from claiming the server before its owner does.
    const key = process.env.QL_SETUP_KEY;
    if (key && !(b.setupKey && b.setupKey.length === key.length && crypto.timingSafeEqual(Buffer.from(b.setupKey), Buffer.from(key))))
      throw forbidden('Wrong setup key. It is the QL_SETUP_KEY value set on the server.');
    const result = db.transaction(() => {
      let slug = slugify(b.business.name);
      for (let i = 2; getBusinessBySlug(db, slug); i++) slug = `${slugify(b.business.name)}-${i}`;
      const bizId = Number(db.prepare('INSERT INTO businesses (slug, name, category, timezone, address, phone, settings, created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(slug, b.business.name, b.business.category, b.business.timezone, b.business.address, b.business.phone, '{}', Date.now()).lastInsertRowid);
      const userId = Number(db.prepare(`INSERT INTO users (business_id, name, email, password_hash, role, is_owner, created_at) VALUES (?,?,?,?,'admin',1,?)`)
        .run(bizId, b.owner.name, b.owner.email, hashPassword(b.owner.password), Date.now()).lastInsertRowid);
      seedWorkspace(ctx, bizId);
      logEvent(db, { businessId: bizId, actor: { type: 'user', id: userId }, action: 'business.create', detail: { slug } });
      return { bizId, userId, slug };
    })();
    const s = createSession(db, result.userId);
    setCookie(reply, req, s.token, s.maxAge);
    return { slug: result.slug };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const b = P(z.object({ email: z.string().trim().toLowerCase().max(120), password: z.string().max(200) }), req.body);
    if (!loginLimit(`${req.ip}|${b.email}`)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.', 'rate_limited');
    const u = db.prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(b.email) as { id: number; business_id: number; password_hash: string } | undefined;
    if (!u || !verifyPassword(b.password, u.password_hash)) throw new HttpError(401, 'Wrong email or password', 'bad_credentials');
    const s = createSession(db, u.id);
    setCookie(reply, req, s.token, s.maxAge);
    logEvent(db, { businessId: u.business_id, actor: { type: 'user', id: u.id }, action: 'user.login' });
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    destroySession(db, req.cookies[COOKIE]);
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => {
    const u = requireUser(req);
    const biz = getBusiness(db, u.business_id)!;
    const perms = (['queue.view', 'queue.create', 'queue.serve', 'queue.manage', 'queue.prioritize', 'appointments.manage', 'analytics.view', 'settings.manage', 'audit.view', 'data.erase', 'ai.use'] as Perm[])
      .filter((p) => can(u, p));
    return { user: u, perms, business: { id: biz.id, slug: biz.slug, name: biz.name, logo: biz.logo, timezone: biz.timezone, aiEnabled: parseSettings(biz.settings).aiEnabled } };
  });

  app.post('/api/auth/password', async (req) => {
    const u = requireUser(req);
    const b = P(z.object({ current: z.string().max(200), next: password }), req.body);
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(u.id) as { password_hash: string };
    if (!verifyPassword(b.current, row.password_hash)) throw bad('Current password is wrong');
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.next), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, crypto.createHash('sha256').update(req.cookies[COOKIE] ?? '').digest('hex'));
    logEvent(db, { businessId: u.business_id, actor: { type: 'user', id: u.id }, action: 'user.password_change' });
    return { ok: true };
  });

  // ===== Staff: queue =================================================================
  app.get('/api/staff/snapshot', async (req) => {
    requirePerm(req, 'queue.view');
    return staffSnapshot(db, bizOf(ctx, req));
  });

  app.post('/api/staff/tokens', async (req) => {
    const u = requirePerm(req, 'queue.create');
    const b = P(z.object({ serviceId: id, name, phone, priorityKey: z.string().max(30).optional().nullable(), priorityReason: z.string().max(200).optional().nullable() }), req.body);
    if (b.priorityKey && !can(u, 'queue.prioritize')) throw forbidden('Your role cannot set priority');
    const t = createToken(db, { businessId: u.business_id, serviceId: b.serviceId, source: 'walkin', name: b.name, phone: b.phone, priorityKey: b.priorityKey, priorityReason: b.priorityReason, actor: actorOf(req) });
    ctx.broadcast(u.business_id);
    return t;
  });

  app.patch('/api/staff/tokens/:id', async (req) => {
    const u = requirePerm(req, 'queue.manage');
    const { id: tid } = P(z.object({ id }), req.params);
    const b = P(z.object({ name, phone }), req.body);
    const t = getToken(db, u.business_id, tid);
    db.prepare('UPDATE tokens SET customer_name = ?, customer_phone = ? WHERE id = ?').run(b.name?.trim() || null, b.phone, t.id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'token.edit_details', tokenId: t.id, detail: { code: t.code } });
    ctx.broadcast(u.business_id);
    return getToken(db, u.business_id, t.id);
  });

  app.post('/api/staff/tokens/:id/:action', async (req) => {
    const p = P(z.object({ id, action: z.enum(Object.keys(TRANSITIONS) as [Action, ...Action[]]) }), req.params);
    const u = requirePerm(req, ACTION_PERM[p.action]);
    const b = P(z.object({
      counterId: id.optional().nullable(), reason: z.string().max(200).optional().nullable(),
      notes: z.string().max(500).optional().nullable(), priorityKey: z.string().max(30).optional().nullable(),
    }), req.body);
    const t = transition(db, { businessId: u.business_id, tokenId: p.id, action: p.action, actor: actorOf(req), userId: u.id, ...b });
    ctx.broadcast(u.business_id, p.action === 'call' || p.action === 'recall' ? calledInfo(t) : undefined);
    return t;
  });

  app.post('/api/staff/counters/:id/next', async (req) => {
    const u = requirePerm(req, 'queue.serve');
    const { id: cid } = P(z.object({ id }), req.params);
    const t = callNext(db, u.business_id, cid, actorOf(req), u.id);
    if (t) ctx.broadcast(u.business_id, calledInfo(t));
    return { token: t };
  });

  app.post('/api/staff/counters/:id/open', async (req) => {
    const u = requirePerm(req, 'queue.serve');
    const { id: cid } = P(z.object({ id }), req.params);
    const { open } = P(z.object({ open: z.boolean() }), req.body);
    const c = getCounter(db, u.business_id, cid);
    db.prepare('UPDATE counters SET is_open = ?, user_id = ? WHERE id = ?').run(open ? 1 : 0, open ? u.id : null, c.id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: open ? 'counter.open' : 'counter.close', detail: { counter: c.name } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });

  app.get('/api/staff/network', async (req) => {
    requirePerm(req, 'queue.view');
    return {
      publicUrl: process.env.QL_PUBLIC_URL || null,
      lan: Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n!.address),
    };
  });

  // ===== Staff: appointments ==========================================================
  app.get('/api/staff/appointments', async (req) => {
    const u = requirePerm(req, 'queue.view');
    const q = P(z.object({ date: date.optional(), q: z.string().trim().max(60).optional() }), req.query);
    const biz = bizOf(ctx, req);
    if (q.q) {
      const like = `%${q.q}%`;
      return db.prepare(`SELECT a.*, s.name service_name FROM appointments a JOIN services s ON s.id = a.service_id
        WHERE a.business_id = ? AND (a.customer_name LIKE ? OR a.customer_phone LIKE ?) ORDER BY a.slot_at DESC LIMIT 100`).all(u.business_id, like, like);
    }
    return db.prepare(`SELECT a.*, s.name service_name, t.code token_code, t.status token_status FROM appointments a JOIN services s ON s.id = a.service_id
      LEFT JOIN tokens t ON t.id = a.token_id WHERE a.business_id = ? AND a.date = ? ORDER BY a.slot, a.id`).all(u.business_id, q.date ?? today(biz));
  });
  app.get('/api/staff/slots', async (req) => {
    const u = requirePerm(req, 'queue.view');
    const q = P(z.object({ serviceId: id, date }), req.query);
    const biz = bizOf(ctx, req);
    return listSlots(db, biz, getService(db, u.business_id, q.serviceId), q.date);
  });
  app.post('/api/staff/appointments', async (req) => {
    const u = requirePerm(req, 'appointments.manage');
    const b = P(z.object({ serviceId: id, date, slot: hhmm, name, phone, note: z.string().max(300).optional().nullable() }), req.body);
    const a = book(db, { businessId: u.business_id, ...b, actor: actorOf(req) });
    ctx.broadcast(u.business_id);
    return a;
  });
  app.post('/api/staff/appointments/:id/:action', async (req) => {
    const u = requirePerm(req, 'appointments.manage');
    const p = P(z.object({ id, action: z.enum(['cancel', 'no_show', 'checkin', 'reschedule']) }), req.params);
    const actor = actorOf(req);
    let result: unknown;
    if (p.action === 'checkin') result = checkIn(db, { businessId: u.business_id, id: p.id, actor });
    else if (p.action === 'reschedule') { const b = P(z.object({ date, slot: hhmm }), req.body); result = reschedule(db, { businessId: u.business_id, id: p.id, ...b, actor }); }
    else result = setAppointmentStatus(db, { businessId: u.business_id, id: p.id, action: p.action, actor });
    ctx.broadcast(u.business_id);
    return result;
  });

  // ===== Admin: configuration ========================================================
  app.get('/api/admin/config', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const biz = bizOf(ctx, req);
    return {
      business: { ...biz, settings: parseSettings(biz.settings) },
      hours: hoursOf(db, u.business_id),
      holidays: db.prepare('SELECT * FROM holidays WHERE business_id = ? ORDER BY date').all(u.business_id),
      services: servicesOf(db, u.business_id),
      counters: countersOf(db, u.business_id),
      users: db.prepare('SELECT id, name, email, role, is_owner, active, created_at FROM users WHERE business_id = ? ORDER BY id').all(u.business_id),
      publicUrl: process.env.QL_PUBLIC_URL || null,
      network: Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n!.address),
      port: Number(process.env.PORT ?? 3000),
    };
  });

  app.put('/api/admin/business', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const b = P(z.object({
      name: z.string().trim().min(2).max(100), category: z.string().max(40), address: z.string().max(300), phone: z.string().max(30),
      email: z.string().max(120), about: z.string().max(1000), timezone, logo, settings: settingsSchema,
    }), req.body);
    const keys = new Set(b.settings.priorityCategories.map((c) => c.key));
    if (keys.size !== b.settings.priorityCategories.length) throw bad('Priority category keys must be unique');
    db.prepare('UPDATE businesses SET name=?, category=?, address=?, phone=?, email=?, about=?, timezone=?, logo=?, settings=? WHERE id=?')
      .run(b.name, b.category, b.address, b.phone, b.email, b.about, b.timezone, b.logo ?? null, JSON.stringify(b.settings), u.business_id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'business.update', detail: { settings: b.settings } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });

  app.put('/api/admin/hours', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const rows = P(z.array(z.object({
      weekday: z.number().int().min(0).max(6), open_time: hhmm.nullable(), close_time: hhmm.nullable(), break_start: hhmm.nullable(), break_end: hhmm.nullable(),
    })).length(7), req.body);
    for (const r of rows) {
      if (!!r.open_time !== !!r.close_time) throw bad('Set both opening and closing time, or neither');
      if (r.open_time && r.close_time && r.open_time >= r.close_time) throw bad('Closing time must be after opening time');
      if (!!r.break_start !== !!r.break_end) throw bad('Set both break start and end, or neither');
      if (r.break_start && r.break_end && (r.break_start >= r.break_end || r.break_start < r.open_time! || r.break_end > r.close_time!)) throw bad('Break must be inside opening hours');
    }
    db.transaction(() => {
      const up = db.prepare('INSERT OR REPLACE INTO operating_hours (business_id, weekday, open_time, close_time, break_start, break_end) VALUES (?,?,?,?,?,?)');
      for (const r of rows) up.run(u.business_id, r.weekday, r.open_time, r.close_time, r.break_start, r.break_end);
    })();
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'hours.update' });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });

  app.post('/api/admin/holidays', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const b = P(z.object({ date, name: z.string().max(80).default('') }), req.body);
    db.prepare('INSERT INTO holidays (business_id, date, name) VALUES (?,?,?)').run(u.business_id, b.date, b.name);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'holiday.add', detail: b });
    return { ok: true };
  });
  app.delete('/api/admin/holidays/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: hid } = P(z.object({ id }), req.params);
    db.prepare('DELETE FROM holidays WHERE id = ? AND business_id = ?').run(hid, u.business_id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'holiday.remove', detail: { id: hid } });
    return { ok: true };
  });

  const serviceBody = z.object({
    name: z.string().trim().min(1).max(80), description: z.string().max(300).default(''),
    prefix: z.string().trim().toUpperCase().regex(/^[A-Z]{1,3}$/, '1–3 letters'),
    avg_minutes: z.number().int().min(1).max(480), walkins: z.boolean(), online_join: z.boolean(), appointments: z.boolean(),
    slot_minutes: z.number().int().min(5).max(240), slot_capacity: z.number().int().min(1).max(50), max_queue: z.number().int().min(0).max(1000),
    active: z.boolean(), sort: z.number().int().min(0).max(1000).default(0),
  });
  const svcVals = (s: z.infer<typeof serviceBody>) => [s.name, s.description, s.prefix, s.avg_minutes, +s.walkins, +s.online_join, +s.appointments, s.slot_minutes, s.slot_capacity, s.max_queue, +s.active, s.sort];
  app.post('/api/admin/services', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const s = P(serviceBody, req.body);
    const sid = Number(db.prepare(`INSERT INTO services (name, description, prefix, avg_minutes, walkins, online_join, appointments, slot_minutes, slot_capacity, max_queue, active, sort, business_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...svcVals(s), u.business_id).lastInsertRowid);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'service.create', detail: s });
    ctx.broadcast(u.business_id);
    return { id: sid };
  });
  app.put('/api/admin/services/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: sid } = P(z.object({ id }), req.params);
    const s = P(serviceBody, req.body);
    getService(db, u.business_id, sid);
    db.prepare(`UPDATE services SET name=?, description=?, prefix=?, avg_minutes=?, walkins=?, online_join=?, appointments=?, slot_minutes=?, slot_capacity=?, max_queue=?, active=?, sort=?
      WHERE id = ? AND business_id = ?`).run(...svcVals(s), sid, u.business_id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'service.update', detail: { id: sid, ...s } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });
  app.delete('/api/admin/services/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: sid } = P(z.object({ id }), req.params);
    getService(db, u.business_id, sid);
    const used = (db.prepare('SELECT (SELECT COUNT(*) FROM tokens WHERE service_id = ?) + (SELECT COUNT(*) FROM appointments WHERE service_id = ?) n').get(sid, sid) as { n: number }).n;
    if (used) throw bad('This service has history. Turn it off (inactive) instead of deleting, so reports stay correct.', 'in_use');
    db.prepare('DELETE FROM services WHERE id = ? AND business_id = ?').run(sid, u.business_id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'service.delete', detail: { id: sid } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });

  const counterBody = z.object({ name: z.string().trim().min(1).max(40), serviceIds: z.array(id).max(50) });
  const setCounterServices = (businessId: number, cid: number, ids: number[]) => {
    for (const sid of ids) getService(db, businessId, sid);
    db.prepare('DELETE FROM counter_services WHERE counter_id = ?').run(cid);
    const ins = db.prepare('INSERT INTO counter_services (counter_id, service_id) VALUES (?,?)');
    for (const sid of new Set(ids)) ins.run(cid, sid);
  };
  app.post('/api/admin/counters', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const b = P(counterBody, req.body);
    const cid = db.transaction(() => {
      const c = Number(db.prepare('INSERT INTO counters (business_id, name) VALUES (?,?)').run(u.business_id, b.name).lastInsertRowid);
      setCounterServices(u.business_id, c, b.serviceIds);
      return c;
    })();
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'counter.create', detail: b });
    ctx.broadcast(u.business_id);
    return { id: cid };
  });
  app.put('/api/admin/counters/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: cid } = P(z.object({ id }), req.params);
    const b = P(counterBody, req.body);
    getCounter(db, u.business_id, cid);
    db.transaction(() => {
      db.prepare('UPDATE counters SET name = ? WHERE id = ?').run(b.name, cid);
      setCounterServices(u.business_id, cid, b.serviceIds);
    })();
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'counter.update', detail: { id: cid, ...b } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });
  app.delete('/api/admin/counters/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: cid } = P(z.object({ id }), req.params);
    const c = getCounter(db, u.business_id, cid);
    const busy = db.prepare(`SELECT 1 FROM tokens WHERE counter_id = ? AND status IN ('called','serving')`).get(cid);
    if (busy) throw bad('This counter is serving someone. Finish first.');
    // Soft delete keeps analytics history; the name is freed for reuse.
    db.prepare(`UPDATE counters SET active = 0, is_open = 0, name = name || ' (removed ' || id || ')' WHERE id = ?`).run(cid);
    db.prepare(`UPDATE tokens SET counter_id = NULL WHERE counter_id = ? AND status = 'waiting'`).run(cid);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'counter.delete', detail: { name: c.name } });
    ctx.broadcast(u.business_id);
    return { ok: true };
  });

  const role = z.enum(['admin', 'receptionist', 'staff']);
  app.post('/api/admin/users', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const b = P(z.object({ name: z.string().trim().min(1).max(80), email, role, password }), req.body);
    const uid = Number(db.prepare('INSERT INTO users (business_id, name, email, password_hash, role, created_at) VALUES (?,?,?,?,?,?)')
      .run(u.business_id, b.name, b.email, hashPassword(b.password), b.role, Date.now()).lastInsertRowid);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'user.create', detail: { id: uid, email: b.email, role: b.role } });
    return { id: uid };
  });
  app.put('/api/admin/users/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: uid } = P(z.object({ id }), req.params);
    const b = P(z.object({ name: z.string().trim().min(1).max(80), role, active: z.boolean(), password: password.optional().or(z.literal('')) }), req.body);
    const target = db.prepare('SELECT id, is_owner FROM users WHERE id = ? AND business_id = ?').get(uid, u.business_id) as { id: number; is_owner: number } | undefined;
    if (!target) throw notFound('User not found');
    if ((target.is_owner || uid === u.id) && (!b.active || b.role !== 'admin')) throw bad('You cannot demote or deactivate the owner or yourself');
    db.transaction(() => {
      db.prepare('UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?').run(b.name, b.role, +b.active, uid);
      if (b.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(b.password), uid);
      if (!b.active || b.password) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
    })();
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'user.update', detail: { id: uid, role: b.role, active: b.active, passwordReset: !!b.password } });
    return { ok: true };
  });

  // ===== Admin: analytics, audit, privacy, backups ====================================
  const rangeQ = (req: FastifyRequest, biz: Business) => {
    const q = P(z.object({ from: date.optional(), to: date.optional() }), req.query);
    const to = q.to ?? today(biz);
    const from = q.from ?? addDays(to, -6);
    if (from > to) throw bad('"from" must be on or before "to"');
    if (from < addDays(to, -400)) throw bad('Range too long (max 400 days)');
    return { from, to };
  };
  app.get('/api/admin/analytics', async (req) => {
    requirePerm(req, 'analytics.view');
    const biz = bizOf(ctx, req);
    const r = rangeQ(req, biz);
    return analytics(db, biz, r.from, r.to);
  });
  app.get('/api/admin/export/tokens.csv', async (req, reply) => {
    const u = requirePerm(req, 'analytics.view');
    const biz = bizOf(ctx, req);
    const r = rangeQ(req, biz);
    const contact = (req.query as { contact?: string }).contact === '1' && can(u, 'data.erase');
    if (contact) logEvent(db, { businessId: biz.id, actor: actorOf(req), action: 'export.with_contact', detail: r });
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="queueless-tokens-${r.from}-to-${r.to}.csv"`);
    return tokensCsv(db, biz, r.from, r.to, contact);
  });
  app.get('/api/admin/export/daily.csv', async (req, reply) => {
    requirePerm(req, 'analytics.view');
    const biz = bizOf(ctx, req);
    const r = rangeQ(req, biz);
    const a = analytics(db, biz, r.from, r.to);
    reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="queueless-daily-${r.from}-to-${r.to}.csv"`);
    return toCsv(['date', 'customers', 'served', 'no_show', 'cancelled', 'avg_wait_min'], a.daily.map((d) => [d.date, d.total, d.served, d.noShow, d.cancelled, d.avgWaitMin?.toFixed(1) ?? '']));
  });

  app.get('/api/admin/audit', async (req) => {
    const u = requirePerm(req, 'audit.view');
    const q = P(z.object({ before: id.optional(), limit: z.coerce.number().int().min(1).max(500).default(100), action: z.string().max(40).optional(), tokenId: id.optional() }), req.query);
    return db.prepare(`SELECT e.*, u.name actor_name, t.code token_code FROM events e LEFT JOIN users u ON u.id = e.actor_id LEFT JOIN tokens t ON t.id = e.token_id
      WHERE e.business_id = ? AND (? IS NULL OR e.id < ?) AND (? IS NULL OR e.action LIKE ?) AND (? IS NULL OR e.token_id = ?)
      ORDER BY e.id DESC LIMIT ?`).all(u.business_id, q.before ?? null, q.before ?? null, q.action ?? null, `${q.action ?? ''}%`, q.tokenId ?? null, q.tokenId ?? null, q.limit);
  });

  app.get('/api/admin/privacy/search', async (req) => {
    const u = requirePerm(req, 'data.erase');
    const { phone: ph } = P(z.object({ phone }), req.query);
    if (!ph) throw bad('Enter a phone number');
    return {
      tokens: db.prepare('SELECT id, code, date, status, customer_name FROM tokens WHERE business_id = ? AND customer_phone = ? ORDER BY id DESC').all(u.business_id, ph),
      appointments: db.prepare('SELECT id, date, slot, status, customer_name FROM appointments WHERE business_id = ? AND customer_phone = ? ORDER BY id DESC').all(u.business_id, ph),
    };
  });
  app.post('/api/admin/privacy/erase', async (req) => {
    const u = requirePerm(req, 'data.erase');
    const { phone: ph } = P(z.object({ phone }), req.body);
    if (!ph) throw bad('Enter a phone number');
    const n = db.transaction(() =>
      db.prepare('UPDATE tokens SET customer_name = NULL, customer_phone = NULL, notes = NULL WHERE business_id = ? AND customer_phone = ?').run(u.business_id, ph).changes +
      db.prepare('UPDATE appointments SET customer_name = NULL, customer_phone = NULL, note = NULL WHERE business_id = ? AND customer_phone = ?').run(u.business_id, ph).changes)();
    // The audit entry records that an erasure happened, not whose data it was.
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'privacy.erase', detail: { records: n } });
    ctx.broadcast(u.business_id);
    return { erased: n };
  });

  const backupDir = () => path.join(ctx.opts.dataDir ?? path.dirname(ctx.opts.dbFile), 'backups');
  // Backups contain every business on this server, so only the owner of the first workspace (the server operator) may manage them.
  const requireOperator = (req: FastifyRequest) => {
    const u = requirePerm(req, 'settings.manage');
    const first = db.prepare('SELECT MIN(id) id FROM businesses').get() as { id: number };
    if (!u.is_owner || u.business_id !== first.id) throw forbidden('Only the server owner can manage backups');
    return u;
  };
  app.get('/api/admin/backups', async (req) => { requireOperator(req); return { dir: backupDir(), encrypted: !!ctx.opts.backupKey, files: listBackups(backupDir()) }; });
  app.post('/api/admin/backups', async (req) => {
    const u = requireOperator(req);
    const file = await backup(db, backupDir(), ctx.opts.backupKey);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'backup.create', detail: { file: path.basename(file) } });
    return { file: path.basename(file) };
  });
  app.get('/api/admin/backups/:name', async (req, reply) => {
    const u = requireOperator(req);
    const { name: n } = P(z.object({ name: z.string().regex(/^queueless-[\w-]+\.db(\.enc)?$/) }), req.params);
    const file = path.join(backupDir(), n);
    if (!fs.existsSync(file)) throw notFound('Backup not found');
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'backup.download', detail: { file: n } });
    reply.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename="${n}"`);
    return reply.send(fs.createReadStream(file));
  });

  // ===== Optional local AI =========================================================
  app.get('/api/ai/status', async (req) => { requirePerm(req, 'ai.use'); return aiStatus(bizOf(ctx, req)); });
  app.get('/api/ai/documents', async (req) => {
    const u = requirePerm(req, 'ai.use');
    return db.prepare('SELECT d.id, d.title, d.chars, d.embed_model, d.created_at, (SELECT COUNT(*) FROM doc_chunks c WHERE c.document_id = d.id) chunks FROM documents d WHERE business_id = ? ORDER BY id DESC').all(u.business_id);
  });
  app.post('/api/ai/documents', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const b = P(z.object({ title: z.string().trim().min(1).max(120), text: z.string().min(1).max(2_000_000) }), req.body);
    const r = await addDocument(db, bizOf(ctx, req), b.title, b.text);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'document.add', detail: { title: b.title, chunks: r.chunks } });
    return r;
  });
  app.delete('/api/ai/documents/:id', async (req) => {
    const u = requirePerm(req, 'settings.manage');
    const { id: did } = P(z.object({ id }), req.params);
    db.prepare('DELETE FROM documents WHERE id = ? AND business_id = ?').run(did, u.business_id);
    logEvent(db, { businessId: u.business_id, actor: actorOf(req), action: 'document.remove', detail: { id: did } });
    return { ok: true };
  });
  app.post('/api/ai/ask', async (req) => {
    const u = requirePerm(req, 'ai.use');
    const b = P(z.object({ question: z.string().trim().min(2).max(1000), mode: z.enum(['docs', 'ops']) }), req.body);
    const biz = bizOf(ctx, req);
    if (b.mode === 'ops' && !can(u, 'analytics.view')) throw forbidden('Only admins can ask about operations data');
    try {
      return b.mode === 'docs' ? await askDocuments(db, biz, b.question) : await askOperations(db, biz, b.question, today(biz));
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw new HttpError(503, `The local AI model is not reachable: ${(e as Error).message}`, 'ai_unavailable');
    }
  });
}
