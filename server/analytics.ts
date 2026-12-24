import type { DB } from './db.ts';
import { addDays, localParts } from './time.ts';
import type { Business } from './queue.ts';

// All numbers are computed from token / appointment rows. Nothing is sampled or invented.
// shortcut: aggregates in JS over the date range; fine for a clinic (~100k rows/yr), move to SQL GROUP BYs past ~1M rows.

interface Row {
  id: number; service_id: number; counter_id: number | null; served_by: number | null; status: string; source: string;
  date: string; created_at: number; queue_at: number; called_at: number | null; serving_at: number | null;
  completed_at: number | null; closed_at: number | null; cancelled_by: string | null; priority: number;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (a: number, b: number) => (b ? (a / b) * 100 : null);
const MIN = 60_000;

export function waitMs(r: Pick<Row, 'called_at' | 'created_at' | 'queue_at' | 'source'>) {
  if (r.called_at == null) return null;
  // For early-arriving appointment holders, waiting starts at their slot time, not at check-in.
  const start = r.source === 'appointment' ? Math.max(r.created_at, r.queue_at) : r.created_at;
  return Math.max(0, r.called_at - start);
}
export const serviceMs = (r: Pick<Row, 'serving_at' | 'completed_at'>) =>
  r.serving_at != null && r.completed_at != null ? r.completed_at - r.serving_at : null;

export function analytics(db: DB, biz: Business, from: string, to: string) {
  const rows = db.prepare(`SELECT id, service_id, counter_id, served_by, status, source, date, created_at, queue_at, called_at, serving_at,
    completed_at, closed_at, cancelled_by, priority FROM tokens WHERE business_id = ? AND date BETWEEN ? AND ?`).all(biz.id, from, to) as Row[];
  const services = db.prepare('SELECT id, name FROM services WHERE business_id = ?').all(biz.id) as { id: number; name: string }[];
  const counters = db.prepare('SELECT id, name FROM counters WHERE business_id = ?').all(biz.id) as { id: number; name: string }[];
  const users = db.prepare('SELECT id, name, role FROM users WHERE business_id = ?').all(biz.id) as { id: number; name: string; role: string }[];
  const appts = db.prepare(`SELECT status, COUNT(*) n FROM appointments WHERE business_id = ? AND date BETWEEN ? AND ? GROUP BY status`).all(biz.id, from, to) as { status: string; n: number }[];

  const completed = rows.filter((r) => r.status === 'completed');
  const waits = rows.map(waitMs).filter((x): x is number => x != null);
  const durs = completed.map(serviceMs).filter((x): x is number => x != null);
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  const abandoned = rows.filter((r) => r.status === 'no_show' || (r.status === 'cancelled' && r.cancelled_by !== 'staff')).length;

  // Daily series over every day in range (zero-filled, so gaps are visible, not hidden).
  const daily: { date: string; total: number; served: number; noShow: number; cancelled: number; avgWaitMin: number | null }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const day = rows.filter((r) => r.date === d);
    const w = day.map(waitMs).filter((x): x is number => x != null);
    daily.push({
      date: d, total: day.length, served: day.filter((r) => r.status === 'completed').length,
      noShow: day.filter((r) => r.status === 'no_show').length, cancelled: day.filter((r) => r.status === 'cancelled').length,
      avgWaitMin: w.length ? avg(w)! / MIN : null,
    });
    if (daily.length > 400) break;
  }

  // Arrivals and average wait by hour of day (business-local).
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, arrivals: 0, waits: [] as number[] }));
  for (const r of rows) {
    const h = hours[localParts(r.created_at, biz.timezone).hour];
    h.arrivals++;
    const w = waitMs(r);
    if (w != null) h.waits.push(w);
  }
  const byHour = hours.map((h) => ({ hour: h.hour, arrivals: h.arrivals, avgWaitMin: h.waits.length ? avg(h.waits)! / MIN : null }));

  const byService = services.map((s) => {
    const rs = rows.filter((r) => r.service_id === s.id);
    const w = rs.map(waitMs).filter((x): x is number => x != null);
    const d = rs.filter((r) => r.status === 'completed').map(serviceMs).filter((x): x is number => x != null);
    return {
      id: s.id, name: s.name, total: rs.length, served: rs.filter((r) => r.status === 'completed').length,
      noShow: rs.filter((r) => r.status === 'no_show').length,
      avgWaitMin: w.length ? avg(w)! / MIN : null, avgServiceMin: d.length ? avg(d)! / MIN : null,
    };
  }).filter((s) => s.total > 0);

  // Utilisation = time spent serving / span between first call and last completion that day, summed over days.
  const byCounter = counters.map((c) => {
    const rs = completed.filter((r) => r.counter_id === c.id && serviceMs(r) != null);
    const busy = rs.reduce((s, r) => s + serviceMs(r)!, 0);
    const spans = new Map<string, { a: number; b: number }>();
    for (const r of rs) {
      const s = spans.get(r.date) ?? { a: Infinity, b: -Infinity };
      s.a = Math.min(s.a, r.called_at ?? r.serving_at!); s.b = Math.max(s.b, r.completed_at!);
      spans.set(r.date, s);
    }
    const span = [...spans.values()].reduce((s, x) => s + (x.b - x.a), 0);
    return { id: c.id, name: c.name, served: rs.length, busyMin: busy / MIN, utilisationPct: span > 0 ? pct(busy, span) : null };
  }).filter((c) => c.served > 0);

  const byStaff = users.map((u) => {
    const rs = completed.filter((r) => r.served_by === u.id);
    const d = rs.map(serviceMs).filter((x): x is number => x != null);
    return { id: u.id, name: u.name, role: u.role, served: rs.length, avgServiceMin: d.length ? avg(d)! / MIN : null };
  }).filter((u) => u.served > 0);

  const apptCount = (s: string) => appts.find((a) => a.status === s)?.n ?? 0;
  const apptTotal = appts.reduce((s, a) => s + a.n, 0);
  const apptDecided = apptCount('completed') + apptCount('no_show') + apptCount('cancelled');

  return {
    range: { from, to },
    summary: {
      total: rows.length, served: completed.length, waiting: count('waiting'), inService: count('called') + count('serving'),
      cancelled: count('cancelled'), noShow: count('no_show'), skipped: count('skipped'),
      avgWaitMin: waits.length ? avg(waits)! / MIN : null, avgServiceMin: durs.length ? avg(durs)! / MIN : null,
      noShowPct: pct(count('no_show'), rows.length), abandonmentPct: pct(abandoned, rows.length),
      walkins: rows.filter((r) => r.source === 'walkin').length, online: rows.filter((r) => r.source === 'online').length,
      fromAppointments: rows.filter((r) => r.source === 'appointment').length,
    },
    appointments: {
      total: apptTotal, booked: apptCount('booked'), checkedIn: apptCount('checked_in'), completed: apptCount('completed'),
      noShow: apptCount('no_show'), cancelled: apptCount('cancelled'),
      completionPct: apptDecided ? pct(apptCount('completed'), apptDecided) : null,
    },
    daily, byHour, byService, byCounter, byStaff,
  };
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Neutralise spreadsheet formula injection and quote when needed.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (header: string[], rows: unknown[][]) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';

/** Token-level export. Contact details excluded unless explicitly requested by an admin. */
export function tokensCsv(db: DB, biz: Business, from: string, to: string, includeContact: boolean) {
  const rows = db.prepare(`SELECT t.*, s.name service, c.name counter, u.name staff FROM tokens t
    JOIN services s ON s.id = t.service_id LEFT JOIN counters c ON c.id = t.counter_id LEFT JOIN users u ON u.id = t.served_by
    WHERE t.business_id = ? AND t.date BETWEEN ? AND ? ORDER BY t.created_at`).all(biz.id, from, to) as (Row & Record<string, unknown>)[];
  const iso = (t: number | null) => (t == null ? '' : new Date(t).toISOString());
  const header = ['date', 'token', 'service', 'source', 'status', 'priority_reason', 'counter', 'staff', 'created', 'called', 'serving', 'completed', 'wait_min', 'service_min'];
  if (includeContact) header.push('name', 'phone');
  return toCsv(header, rows.map((r) => {
    const w = waitMs(r); const d = serviceMs(r);
    const line: unknown[] = [r.date, r.code, r.service, r.source, r.status, r.priority_reason, r.counter, r.staff, iso(r.created_at), iso(r.called_at),
      iso(r.serving_at), iso(r.completed_at), w == null ? '' : (w / MIN).toFixed(1), d == null ? '' : (d / MIN).toFixed(1)];
    if (includeContact) line.push(r.customer_name, r.customer_phone);
    return line;
  }));
}
