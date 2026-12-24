import type { DB } from './db.ts';
import { parseSettings, type Settings } from './settings.ts';
import { localParts, zonedToEpoch, toMinutes } from './time.ts';
import { blendedAvgMs, estimateWait, type Estimate } from './estimate.ts';
import { bad, conflict, notFound, publicId } from './util.ts';

export type Status = 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled' | 'no_show';
export type Actor = { type: 'user'; id: number } | { type: 'customer' } | { type: 'system' };

export interface Business {
  id: number; slug: string; name: string; category: string; address: string; phone: string; email: string;
  about: string; logo: string | null; timezone: string; settings: string; created_at: number;
}
export interface Service {
  id: number; business_id: number; name: string; description: string; prefix: string; avg_minutes: number;
  walkins: number; online_join: number; appointments: number; slot_minutes: number; slot_capacity: number;
  max_queue: number; active: number; sort: number;
}
export interface Token {
  id: number; business_id: number; service_id: number; public_id: string; date: string; number: number; code: string;
  status: Status; source: 'walkin' | 'online' | 'appointment'; priority: number; priority_reason: string | null;
  queue_at: number; appointment_id: number | null; counter_id: number | null; served_by: number | null;
  customer_name: string | null; customer_phone: string | null; notes: string | null; call_count: number;
  created_at: number; called_at: number | null; serving_at: number | null; completed_at: number | null;
  closed_at: number | null; cancelled_by: string | null;
}

// ---- State machine -------------------------------------------------------
// action -> allowed source states -> resulting state
export const TRANSITIONS = {
  call:       { from: ['waiting'], to: 'called' },
  recall:     { from: ['called'], to: 'called' },
  start:      { from: ['called'], to: 'serving' },
  complete:   { from: ['serving'], to: 'completed' },
  skip:       { from: ['waiting', 'called'], to: 'skipped' },
  requeue:    { from: ['skipped'], to: 'waiting' },
  no_show:    { from: ['waiting', 'called', 'skipped'], to: 'no_show' },
  cancel:     { from: ['waiting', 'called', 'skipped'], to: 'cancelled' },
  transfer:   { from: ['waiting', 'called', 'serving'], to: null },   // status kept, or serving -> called
  prioritize: { from: ['waiting'], to: 'waiting' },
  note:       { from: ['waiting', 'called', 'serving', 'completed'], to: null },
} as const satisfies Record<string, { from: readonly Status[]; to: Status | null }>;
export type Action = keyof typeof TRANSITIONS;
export const ACTIVE: Status[] = ['waiting', 'called', 'serving'];

export const ORDER = 'priority DESC, queue_at ASC, id ASC';

export function logEvent(db: DB, e: {
  businessId: number; actor: Actor; action: string; tokenId?: number | null; appointmentId?: number | null;
  from?: string | null; to?: string | null; detail?: unknown;
}) {
  db.prepare(`INSERT INTO events (business_id, actor_type, actor_id, action, token_id, appointment_id, from_status, to_status, detail, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    e.businessId, e.actor.type, e.actor.type === 'user' ? e.actor.id : null, e.action,
    e.tokenId ?? null, e.appointmentId ?? null, e.from ?? null, e.to ?? null,
    e.detail === undefined ? null : JSON.stringify(e.detail), Date.now(),
  );
}

// ---- Lookups (always scoped by business for tenant isolation) -------------
export const getBusiness = (db: DB, id: number) => db.prepare('SELECT * FROM businesses WHERE id = ?').get(id) as Business | undefined;
export const getBusinessBySlug = (db: DB, slug: string) => db.prepare('SELECT * FROM businesses WHERE slug = ?').get(slug) as Business | undefined;
export function getService(db: DB, businessId: number, id: number) {
  const s = db.prepare('SELECT * FROM services WHERE id = ? AND business_id = ?').get(id, businessId) as Service | undefined;
  if (!s) throw notFound('Service not found');
  return s;
}
export function getToken(db: DB, businessId: number, id: number) {
  const t = db.prepare('SELECT * FROM tokens WHERE id = ? AND business_id = ?').get(id, businessId) as Token | undefined;
  if (!t) throw notFound('Token not found');
  return t;
}
export function getCounter(db: DB, businessId: number, id: number) {
  const c = db.prepare('SELECT * FROM counters WHERE id = ? AND business_id = ? AND active = 1').get(id, businessId) as
    { id: number; name: string; is_open: number; user_id: number | null } | undefined;
  if (!c) throw notFound('Counter not found');
  return c;
}
const counterServiceIds = (db: DB, counterId: number) =>
  (db.prepare('SELECT service_id FROM counter_services WHERE counter_id = ?').all(counterId) as { service_id: number }[]).map((r) => r.service_id);

// ---- Hours ----------------------------------------------------------------
export function dayHours(db: DB, biz: Business, date: string) {
  const holiday = db.prepare('SELECT name FROM holidays WHERE business_id = ? AND date = ?').get(biz.id, date) as { name: string } | undefined;
  if (holiday) return { open: false as const, holiday: holiday.name || 'Holiday' };
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const h = db.prepare('SELECT * FROM operating_hours WHERE business_id = ? AND weekday = ?').get(biz.id, weekday) as
    { open_time: string | null; close_time: string | null; break_start: string | null; break_end: string | null } | undefined;
  if (!h?.open_time || !h.close_time) return { open: false as const, holiday: null };
  const tz = biz.timezone;
  return {
    open: true as const, holiday: null,
    openTime: h.open_time, closeTime: h.close_time, breakStart: h.break_start, breakEnd: h.break_end,
    openAt: zonedToEpoch(date, h.open_time, tz), closeAt: zonedToEpoch(date, h.close_time, tz),
    breaks: h.break_start && h.break_end ? [{ start: zonedToEpoch(date, h.break_start, tz), end: zonedToEpoch(date, h.break_end, tz) }] : [],
  };
}

export function openState(db: DB, biz: Business, now = Date.now()) {
  const { date, minutes } = localParts(now, biz.timezone);
  const h = dayHours(db, biz, date);
  if (!h.open) return { isOpen: false, onBreak: false, today: h, date };
  const isOpen = minutes >= toMinutes(h.openTime) && minutes < toMinutes(h.closeTime);
  const onBreak = isOpen && !!h.breakStart && !!h.breakEnd && minutes >= toMinutes(h.breakStart) && minutes < toMinutes(h.breakEnd);
  return { isOpen, onBreak, today: h, date };
}

// ---- Token creation ---------------------------------------------------------
export interface CreateTokenInput {
  businessId: number; serviceId: number; source: Token['source'];
  name?: string | null; phone?: string | null;
  priorityKey?: string | null; priorityReason?: string | null;
  appointmentId?: number | null; queueAt?: number;
  actor: Actor; now?: number;
}

export function createToken(db: DB, input: CreateTokenInput): Token {
  // IMMEDIATE takes the write lock up front: concurrent joins serialize here, so
  // numbering, capacity checks and the insert see one consistent state.
  return db.transaction(() => {
    const now = input.now ?? Date.now();
    const biz = getBusiness(db, input.businessId);
    if (!biz) throw notFound('Business not found');
    const settings = parseSettings(biz.settings);
    const svc = getService(db, biz.id, input.serviceId);
    if (!svc.active) throw bad('This service is not available right now', 'service_inactive');
    const date = localParts(now, biz.timezone).date;

    if (input.source === 'online') {
      if (!settings.allowOnlineJoin || !svc.online_join) throw bad('Online joining is turned off for this service', 'online_join_off');
      if (settings.joinOnlyWhenOpen && !openState(db, biz, now).isOpen) throw bad('The queue is closed right now. Please check opening hours.', 'closed');
      if (settings.requireName && !input.name?.trim()) throw bad('Name is required', 'name_required');
      if (settings.requirePhone && !input.phone) throw bad('Phone number is required', 'phone_required');
    }

    if (input.source !== 'appointment') {
      const svcActive = (db.prepare(`SELECT COUNT(*) n FROM tokens WHERE business_id=? AND date=? AND service_id=? AND status IN ('waiting','called','serving')`)
        .get(biz.id, date, svc.id) as { n: number }).n;
      if (svc.max_queue > 0 && svcActive >= svc.max_queue) throw conflict(`The ${svc.name} queue is full right now`, 'queue_full');
      if (settings.maxQueueTotal > 0) {
        const all = (db.prepare(`SELECT COUNT(*) n FROM tokens WHERE business_id=? AND date=? AND status IN ('waiting','called','serving')`)
          .get(biz.id, date) as { n: number }).n;
        if (all >= settings.maxQueueTotal) throw conflict('The queue is full right now', 'queue_full');
      }
    }

    let priority = 0;
    let priorityReason: string | null = null;
    if (input.priorityKey) {
      if (input.actor.type !== 'user') throw bad('Priority can only be set by staff');
      const cat = settings.priorityCategories.find((c) => c.key === input.priorityKey);
      if (!cat) throw bad('Unknown priority category');
      priority = cat.weight;
      priorityReason = [cat.label, input.priorityReason?.trim()].filter(Boolean).join(': ');
    }

    const { last_number: number } = db.prepare(`
      INSERT INTO token_sequences (business_id, service_id, date, last_number) VALUES (?,?,?,1)
      ON CONFLICT (business_id, service_id, date) DO UPDATE SET last_number = last_number + 1
      RETURNING last_number`).get(biz.id, svc.id, date) as { last_number: number };
    const code = `${svc.prefix}-${String(number).padStart(3, '0')}`;

    const info = db.prepare(`INSERT INTO tokens
      (business_id, service_id, public_id, date, number, code, status, source, priority, priority_reason, queue_at,
       appointment_id, customer_name, customer_phone, created_at)
      VALUES (?,?,?,?,?,?,'waiting',?,?,?,?,?,?,?,?)`).run(
      biz.id, svc.id, publicId(), date, number, code, input.source, priority, priorityReason,
      input.queueAt ?? now, input.appointmentId ?? null, input.name?.trim() || null, input.phone || null, now,
    );
    const id = Number(info.lastInsertRowid);
    logEvent(db, { businessId: biz.id, actor: input.actor, action: 'token.create', tokenId: id, to: 'waiting', detail: { code, source: input.source, priority: priorityReason } });
    return getToken(db, biz.id, id);
  }).immediate();
}

// ---- Transitions ------------------------------------------------------------
export interface TransitionInput {
  businessId: number; tokenId: number; action: Action; actor: Actor;
  counterId?: number | null; reason?: string | null; notes?: string | null; priorityKey?: string | null;
  userId?: number | null; now?: number;
}

export function transition(db: DB, i: TransitionInput): Token {
  return db.transaction(() => {
    const now = i.now ?? Date.now();
    const t = getToken(db, i.businessId, i.tokenId);
    const rule = TRANSITIONS[i.action];
    if (!rule) throw bad('Unknown action');
    if (!(rule.from as readonly Status[]).includes(t.status)) {
      throw conflict(`Cannot ${i.action.replace('_', ' ')} a token that is ${t.status.replace('_', ' ')}`, 'invalid_transition');
    }
    const from = t.status;
    let to: Status = rule.to ?? t.status;
    const set: Record<string, unknown> = {};

    switch (i.action) {
      case 'call': {
        if (!i.counterId) throw bad('Choose a counter to call this token to');
        const c = getCounter(db, i.businessId, i.counterId);
        assertCounterServes(db, c.id, t.service_id);
        assertCounterFree(db, c.id, t.id);
        Object.assign(set, { counter_id: c.id, called_at: now, call_count: t.call_count + 1, served_by: i.userId ?? null });
        break;
      }
      case 'recall': set.call_count = t.call_count + 1; set.called_at = now; break;
      case 'start': set.serving_at = now; if (i.userId) set.served_by = i.userId; break;
      case 'complete': set.completed_at = now; if (i.notes != null) set.notes = i.notes; break;
      case 'skip': set.counter_id = null; break;
      case 'requeue': Object.assign(set, { queue_at: now, counter_id: null, called_at: null }); break;
      case 'no_show': Object.assign(set, { closed_at: now, counter_id: null }); break;
      case 'cancel': Object.assign(set, { closed_at: now, counter_id: null, cancelled_by: i.actor.type === 'customer' ? 'customer' : 'staff' }); break;
      case 'transfer': {
        if (!i.counterId) throw bad('Choose a counter');
        const c = getCounter(db, i.businessId, i.counterId);
        if (c.id === t.counter_id) throw bad('Token is already at this counter');
        assertCounterServes(db, c.id, t.service_id);
        if (t.status !== 'waiting') assertCounterFree(db, c.id, t.id);
        set.counter_id = c.id;
        if (t.status === 'serving') { to = 'called'; set.called_at = now; set.serving_at = null; }
        break;
      }
      case 'prioritize': {
        const biz = getBusiness(db, i.businessId)!;
        const settings = parseSettings(biz.settings);
        if (!i.priorityKey) { set.priority = 0; set.priority_reason = null; break; }
        const cat = settings.priorityCategories.find((c) => c.key === i.priorityKey);
        if (!cat) throw bad('Unknown priority category');
        if (!i.reason?.trim()) throw bad('A reason is required to prioritise a token', 'reason_required');
        set.priority = cat.weight;
        set.priority_reason = `${cat.label}: ${i.reason.trim()}`;
        break;
      }
      case 'note': set.notes = i.notes ?? null; break;
    }
    set.status = to;

    const cols = Object.keys(set);
    // Optimistic guard: the WHERE status = ? makes a lost race fail loudly instead of double-applying.
    const r = db.prepare(`UPDATE tokens SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND status = ?`)
      .run(...cols.map((c) => set[c] as never), t.id, from);
    if (r.changes !== 1) throw conflict('This token was just changed by someone else. Refresh and try again.', 'stale');

    // Keep the linked appointment in step.
    if (t.appointment_id && (to === 'completed' || to === 'no_show' || to === 'cancelled')) {
      db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ? AND business_id = ?')
        .run(to === 'completed' ? 'completed' : to === 'no_show' ? 'no_show' : 'cancelled', now, t.appointment_id, i.businessId);
    }

    logEvent(db, {
      businessId: i.businessId, actor: i.actor, action: `token.${i.action}`, tokenId: t.id, from, to,
      detail: { code: t.code, counterId: i.counterId ?? undefined, reason: i.reason ?? undefined },
    });
    return getToken(db, i.businessId, t.id);
  }).immediate();
}

function assertCounterServes(db: DB, counterId: number, serviceId: number) {
  if (!counterServiceIds(db, counterId).includes(serviceId)) throw bad('That counter does not handle this service', 'counter_service_mismatch');
}

function assertCounterFree(db: DB, counterId: number, exceptTokenId: number) {
  const busy = db.prepare(`SELECT code FROM tokens WHERE counter_id = ? AND status IN ('called','serving') AND id != ?`).get(counterId, exceptTokenId) as { code: string } | undefined;
  if (busy) throw conflict(`This counter is still handling ${busy.code}. Complete, skip or transfer it first.`, 'counter_busy');
}

/** Atomically pick the next waiting token this counter can serve and call it. */
export function callNext(db: DB, businessId: number, counterId: number, actor: Actor, userId?: number, now = Date.now()) {
  return db.transaction(() => {
    const c = getCounter(db, businessId, counterId);
    assertCounterFree(db, c.id, -1);
    const svcIds = counterServiceIds(db, c.id);
    if (!svcIds.length) throw bad('This counter has no services assigned. Ask an admin to assign services.', 'no_services');
    const biz = getBusiness(db, businessId)!;
    const date = localParts(now, biz.timezone).date;
    const next = db.prepare(`SELECT id FROM tokens WHERE business_id = ? AND date = ? AND status = 'waiting'
      AND service_id IN (${svcIds.map(() => '?').join(',')}) AND (counter_id IS NULL OR counter_id = ?)
      ORDER BY ${ORDER} LIMIT 1`).get(businessId, date, ...svcIds, c.id) as { id: number } | undefined;
    if (!next) return null;
    return transition(db, { businessId, tokenId: next.id, action: 'call', counterId: c.id, actor, userId, now });
  }).immediate();
}

// ---- Estimation inputs ---------------------------------------------------
const HISTORY_DAYS = 30;
export function serviceAvgMs(db: DB, svc: Service, now = Date.now()) {
  const rows = db.prepare(`SELECT completed_at - serving_at d FROM tokens WHERE service_id = ? AND status = 'completed'
    AND serving_at IS NOT NULL AND completed_at IS NOT NULL AND completed_at > ? AND completed_at - serving_at BETWEEN 30000 AND 14400000
    ORDER BY completed_at DESC LIMIT 500`).all(svc.id, now - HISTORY_DAYS * 864e5) as { d: number }[];
  return { avgMs: blendedAvgMs(svc.avg_minutes, rows.map((r) => r.d)), samples: rows.length };
}

/** Everything needed to estimate one service's queue, computed once. */
export function serviceQueueContext(db: DB, biz: Business, svc: Service, now = Date.now()) {
  const st = openState(db, biz, now);
  const counters = db.prepare(`SELECT c.id FROM counters c JOIN counter_services cs ON cs.counter_id = c.id
    WHERE c.business_id = ? AND c.active = 1 AND c.is_open = 1 AND cs.service_id = ?`).all(biz.id, svc.id) as { id: number }[];
  const ids = counters.map((c) => c.id);
  const inService = ids.length
    ? (db.prepare(`SELECT COALESCE(serving_at, called_at) s FROM tokens WHERE counter_id IN (${ids.map(() => '?').join(',')}) AND status IN ('called','serving')`)
        .all(...ids) as { s: number }[]).map((r) => now - r.s)
    : [];
  const appts = (db.prepare(`SELECT slot_at FROM appointments WHERE business_id = ? AND service_id = ? AND date = ? AND status = 'booked' AND slot_at >= ?`)
    .all(biz.id, svc.id, st.date, now - 15 * 60_000) as { slot_at: number }[]).map((r) => r.slot_at);
  const { avgMs, samples } = serviceAvgMs(db, svc, now);
  return {
    now, avgMs, samples, openCounters: ids.length, inServiceElapsedMs: inService, appointmentSlots: appts,
    breaks: st.today.open ? st.today.breaks : [], closeAt: st.today.open ? st.today.closeAt : null,
  };
}

export function aheadOf(db: DB, t: Token) {
  return (db.prepare(`SELECT COUNT(*) n FROM tokens WHERE business_id = ? AND date = ? AND service_id = ? AND status = 'waiting' AND id != ?
    AND (priority > ? OR (priority = ? AND (queue_at < ? OR (queue_at = ? AND id < ?))))`)
    .get(t.business_id, t.date, t.service_id, t.id, t.priority, t.priority, t.queue_at, t.queue_at, t.id) as { n: number }).n;
}

export function estimateFor(ctx: ReturnType<typeof serviceQueueContext>, ahead: number): Estimate {
  return estimateWait({ ...ctx, ahead });
}
