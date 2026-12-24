// Read models for the screens. Public views never include names, phones or notes.
import type { DB } from './db.ts';
import { parseSettings } from './settings.ts';
import { addDays, localParts } from './time.ts';
import { serviceMs, waitMs } from './analytics.ts';
import {
  aheadOf, estimateFor, getService, openState, ORDER, serviceQueueContext, type Business, type Service, type Token,
} from './queue.ts';

const MIN = 60_000;
const avgMin = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length / MIN) : null;
};
const round = (ms: number | null) => (ms == null ? null : Math.round(ms / MIN));

export function servicesOf(db: DB, bizId: number, activeOnly = false) {
  return db.prepare(`SELECT * FROM services WHERE business_id = ? ${activeOnly ? 'AND active = 1' : ''} ORDER BY sort, id`).all(bizId) as Service[];
}

export function countersOf(db: DB, bizId: number) {
  const counters = db.prepare(`SELECT c.id, c.name, c.is_open, c.user_id, u.name user_name FROM counters c LEFT JOIN users u ON u.id = c.user_id
    WHERE c.business_id = ? AND c.active = 1 ORDER BY c.name`).all(bizId) as { id: number; name: string; is_open: number; user_id: number | null; user_name: string | null }[];
  const links = db.prepare(`SELECT cs.counter_id, cs.service_id FROM counter_services cs JOIN counters c ON c.id = cs.counter_id WHERE c.business_id = ?`).all(bizId) as { counter_id: number; service_id: number }[];
  return counters.map((c) => ({ ...c, serviceIds: links.filter((l) => l.counter_id === c.id).map((l) => l.service_id) }));
}

export function hoursOf(db: DB, bizId: number) {
  return db.prepare('SELECT weekday, open_time, close_time, break_start, break_end FROM operating_hours WHERE business_id = ? ORDER BY weekday').all(bizId) as
    { weekday: number; open_time: string | null; close_time: string | null; break_start: string | null; break_end: string | null }[];
}

export function staffSnapshot(db: DB, biz: Business, now = Date.now()) {
  const st = openState(db, biz, now);
  const services = servicesOf(db, biz.id);
  const tokens = db.prepare(`SELECT * FROM tokens WHERE business_id = ? AND date = ? ORDER BY ${ORDER}`).all(biz.id, st.date) as Token[];
  const counters = countersOf(db, biz.id);

  const svcViews = services.map((svc) => {
    const ctx = serviceQueueContext(db, biz, svc, now);
    const waiting = tokens.filter((t) => t.service_id === svc.id && t.status === 'waiting');
    return {
      ...svc, waiting: waiting.length, avgMin: Math.round(ctx.avgMs / MIN), historySamples: ctx.samples, openCounters: ctx.openCounters,
      nextEstimateMin: round(estimateFor(ctx, waiting.length).waitMs),
      estimates: Object.fromEntries(waiting.map((t, i) => [t.id, round(estimateFor(ctx, i).waitMs)])),
    };
  });
  const estimates = Object.assign({}, ...svcViews.map((s) => s.estimates)) as Record<number, number | null>;
  const count = (s: string) => tokens.filter((t) => t.status === s).length;

  return {
    date: st.date, now, isOpen: st.isOpen, onBreak: st.onBreak, today: st.today,
    settings: parseSettings(biz.settings),
    services: svcViews.map(({ estimates: _e, ...s }) => s),
    counters: counters.map((c) => ({ ...c, current: tokens.find((t) => t.counter_id === c.id && (t.status === 'called' || t.status === 'serving')) ?? null })),
    tokens: tokens.map((t) => ({ ...t, estimateMin: t.status === 'waiting' ? estimates[t.id] ?? null : null })),
    stats: {
      total: tokens.length, waiting: count('waiting'), called: count('called'), serving: count('serving'), completed: count('completed'),
      skipped: count('skipped'), cancelled: count('cancelled'), noShow: count('no_show'),
      // Workload = estimated minutes of work still queued, across all services.
      workloadMin: Math.round(svcViews.reduce((s, v) => s + v.waiting * v.avgMin, 0)),
      avgWaitMin: avgMin(tokens.map(waitMs)),
      avgServiceMin: avgMin(tokens.filter((t) => t.status === 'completed').map(serviceMs)),
    },
  };
}

export function publicBusiness(db: DB, biz: Business, now = Date.now()) {
  const st = openState(db, biz, now);
  const settings = parseSettings(biz.settings);
  const today = localParts(now, biz.timezone).date;
  const services = servicesOf(db, biz.id, true).map((svc) => {
    const ctx = serviceQueueContext(db, biz, svc, now);
    const waiting = (db.prepare(`SELECT COUNT(*) n FROM tokens WHERE business_id = ? AND date = ? AND service_id = ? AND status = 'waiting'`).get(biz.id, st.date, svc.id) as { n: number }).n;
    const est = estimateFor(ctx, waiting);
    return {
      id: svc.id, name: svc.name, description: svc.description, prefix: svc.prefix, avgMin: Math.round(ctx.avgMs / MIN),
      onlineJoin: !!svc.online_join && settings.allowOnlineJoin, appointments: !!svc.appointments, waiting,
      estimateMin: round(est.waitMs), counterOpen: ctx.openCounters > 0, full: svc.max_queue > 0 && waiting >= svc.max_queue,
    };
  });
  const holidays = db.prepare('SELECT date, name FROM holidays WHERE business_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(biz.id, today, addDays(today, 30));
  return {
    slug: biz.slug, name: biz.name, category: biz.category, about: biz.about, address: biz.address, phone: biz.phone,
    logo: biz.logo, timezone: biz.timezone, isOpen: st.isOpen, onBreak: st.onBreak, today: st.today,
    hours: hoursOf(db, biz.id), holidays, services,
    policy: {
      requireName: settings.requireName, requirePhone: settings.requirePhone, joinOnlyWhenOpen: settings.joinOnlyWhenOpen,
      bookingDaysAhead: settings.bookingDaysAhead, cancelCutoffMin: settings.cancelCutoffMin, notifyWhenAhead: settings.notifyWhenAhead,
    },
  };
}

export function publicToken(db: DB, biz: Business, t: Token, now = Date.now()) {
  const svc = getService(db, biz.id, t.service_id);
  const active = t.status === 'waiting';
  const ahead = active ? aheadOf(db, t) : 0;
  const est = active ? estimateFor(serviceQueueContext(db, biz, svc, now), ahead) : null;
  const counter = t.counter_id ? (db.prepare('SELECT name FROM counters WHERE id = ?').get(t.counter_id) as { name: string } | undefined)?.name : null;
  const nowServing = db.prepare(`SELECT t.code, t.status, c.name counter FROM tokens t LEFT JOIN counters c ON c.id = t.counter_id
    WHERE t.business_id = ? AND t.date = ? AND t.service_id = ? AND t.status IN ('called','serving') ORDER BY t.called_at DESC`).all(biz.id, t.date, t.service_id);
  return {
    publicId: t.public_id, code: t.code, status: t.status, source: t.source, date: t.date,
    service: { id: svc.id, name: svc.name }, counter, ahead,
    estimateMin: est ? round(est.waitMs) : null, beyondClose: est?.beyondClose ?? false, noCounterOpen: est?.reason === 'no_counter_open',
    nowServing, createdAt: t.created_at, calledAt: t.called_at, callCount: t.call_count,
    canCancel: ['waiting', 'skipped'].includes(t.status) && t.date === localParts(now, biz.timezone).date,
    business: { name: biz.name, slug: biz.slug, phone: biz.phone, address: biz.address, logo: biz.logo, notifyWhenAhead: parseSettings(biz.settings).notifyWhenAhead },
    serverTime: now,
  };
}

export function displayView(db: DB, biz: Business, now = Date.now()) {
  const st = openState(db, biz, now);
  const settings = parseSettings(biz.settings);
  const q = (sql: string) => db.prepare(sql).all(biz.id, st.date);
  const active = q(`SELECT t.code, t.status, t.called_at, t.call_count, t.service_id, c.name counter FROM tokens t LEFT JOIN counters c ON c.id = t.counter_id
    WHERE t.business_id = ? AND t.date = ? AND t.status IN ('called','serving') ORDER BY t.called_at DESC`);
  const waiting = db.prepare(`SELECT code, service_id FROM tokens WHERE business_id = ? AND date = ? AND status = 'waiting' ORDER BY ${ORDER}`).all(biz.id, st.date) as { code: string; service_id: number }[];
  const recent = q(`SELECT code FROM tokens WHERE business_id = ? AND date = ? AND status = 'completed' ORDER BY completed_at DESC LIMIT 8`);
  const services = servicesOf(db, biz.id, true).map((s) => ({
    id: s.id, name: s.name, next: waiting.filter((w) => w.service_id === s.id).slice(0, 5).map((w) => w.code),
    waiting: waiting.filter((w) => w.service_id === s.id).length,
  }));
  return {
    name: biz.name, logo: biz.logo, slug: biz.slug, isOpen: st.isOpen, onBreak: st.onBreak,
    layout: settings.displayLayout, sound: settings.displaySound, message: settings.displayMessage,
    active, services, recent, serverTime: now,
  };
}
