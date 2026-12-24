import type { DB } from './db.ts';
import { parseSettings } from './settings.ts';
import { addDays, fromMinutes, localParts, toMinutes, zonedToEpoch } from './time.ts';
import { createToken, dayHours, getBusiness, getService, logEvent, type Actor, type Business, type Service } from './queue.ts';
import { bad, conflict, notFound, publicId } from './util.ts';

export interface Appointment {
  id: number; business_id: number; service_id: number; public_id: string; date: string; slot: string; slot_at: number;
  status: 'booked' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
  customer_name: string | null; customer_phone: string | null; note: string | null; source: string;
  token_id: number | null; created_at: number; updated_at: number;
}

// Statuses that occupy capacity.
const HOLDS = `('booked','checked_in','completed')`;

export function listSlots(db: DB, biz: Business, svc: Service, date: string, now = Date.now(), excludeId = 0) {
  if (!svc.appointments || !svc.active) return [];
  const h = dayHours(db, biz, date);
  if (!h.open) return [];
  const taken = new Map(
    (db.prepare(`SELECT slot, COUNT(*) n FROM appointments WHERE business_id = ? AND service_id = ? AND date = ? AND status IN ${HOLDS} AND id != ? GROUP BY slot`)
      .all(biz.id, svc.id, date, excludeId) as { slot: string; n: number }[]).map((r) => [r.slot, r.n]),
  );
  const out: { slot: string; remaining: number; capacity: number }[] = [];
  const close = toMinutes(h.closeTime);
  const bs = h.breakStart ? toMinutes(h.breakStart) : -1;
  const be = h.breakEnd ? toMinutes(h.breakEnd) : -1;
  for (let m = toMinutes(h.openTime); m + svc.slot_minutes <= close; m += svc.slot_minutes) {
    if (bs >= 0 && m < be && m + svc.slot_minutes > bs) continue; // overlaps break
    const slot = fromMinutes(m);
    if (zonedToEpoch(date, slot, biz.timezone) < now) continue;
    out.push({ slot, capacity: svc.slot_capacity, remaining: Math.max(0, svc.slot_capacity - (taken.get(slot) ?? 0)) });
  }
  return out;
}

function assertBookable(db: DB, biz: Business, svc: Service, date: string, slot: string, actor: Actor, now: number, excludeId = 0) {
  if (!svc.appointments) throw bad('This service does not take appointments', 'no_appointments');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(slot)) throw bad('Invalid date or time');
  const settings = parseSettings(biz.settings);
  const today = localParts(now, biz.timezone).date;
  if (date < today) throw bad('That date is in the past');
  if (actor.type === 'customer' && date > addDays(today, settings.bookingDaysAhead)) {
    throw bad(`Bookings open ${settings.bookingDaysAhead} days ahead`, 'too_far_ahead');
  }
  const s = listSlots(db, biz, svc, date, now, excludeId).find((x) => x.slot === slot);
  if (!s) throw bad('That time is not available', 'slot_unavailable');
  if (s.remaining <= 0) throw conflict('That time was just booked. Please choose another.', 'slot_full');
}

export function getAppointment(db: DB, businessId: number, id: number) {
  const a = db.prepare('SELECT * FROM appointments WHERE id = ? AND business_id = ?').get(id, businessId) as Appointment | undefined;
  if (!a) throw notFound('Appointment not found');
  return a;
}

export function book(db: DB, i: {
  businessId: number; serviceId: number; date: string; slot: string;
  name?: string | null; phone?: string | null; note?: string | null; actor: Actor; now?: number;
}) {
  return db.transaction(() => {
    const now = i.now ?? Date.now();
    const biz = getBusiness(db, i.businessId);
    if (!biz) throw notFound('Business not found');
    const svc = getService(db, biz.id, i.serviceId);
    const settings = parseSettings(biz.settings);
    if (i.actor.type === 'customer') {
      if (settings.requireName && !i.name?.trim()) throw bad('Name is required', 'name_required');
      if (!i.phone) throw bad('A phone number is required to book an appointment', 'phone_required');
    }
    assertBookable(db, biz, svc, i.date, i.slot, i.actor, now);
    if (i.phone) {
      const dup = db.prepare(`SELECT slot FROM appointments WHERE business_id = ? AND service_id = ? AND date = ? AND customer_phone = ? AND status = 'booked'`)
        .get(biz.id, svc.id, i.date, i.phone) as { slot: string } | undefined;
      if (dup) throw conflict(`This phone number already has a ${svc.name} booking at ${dup.slot} that day`, 'duplicate_booking');
    }
    const info = db.prepare(`INSERT INTO appointments (business_id, service_id, public_id, date, slot, slot_at, status, customer_name, customer_phone, note, source, created_at, updated_at)
      VALUES (?,?,?,?,?,?,'booked',?,?,?,?,?,?)`).run(
      biz.id, svc.id, publicId(), i.date, i.slot, zonedToEpoch(i.date, i.slot, biz.timezone),
      i.name?.trim() || null, i.phone || null, i.note?.trim() || null, i.actor.type === 'customer' ? 'online' : 'staff', now, now,
    );
    const id = Number(info.lastInsertRowid);
    logEvent(db, { businessId: biz.id, actor: i.actor, action: 'appointment.book', appointmentId: id, to: 'booked', detail: { date: i.date, slot: i.slot, service: svc.name } });
    return getAppointment(db, biz.id, id);
  }).immediate();
}

function customerCutoff(biz: Business, a: Appointment, now: number) {
  const { cancelCutoffMin } = parseSettings(biz.settings);
  if (now > a.slot_at - cancelCutoffMin * 60_000) throw bad(`Changes are allowed up to ${cancelCutoffMin} minutes before the appointment. Please call the clinic.`, 'too_late');
}

export function reschedule(db: DB, i: { businessId: number; id: number; date: string; slot: string; actor: Actor; now?: number }) {
  return db.transaction(() => {
    const now = i.now ?? Date.now();
    const biz = getBusiness(db, i.businessId)!;
    const a = getAppointment(db, biz.id, i.id);
    if (a.status !== 'booked') throw conflict(`Cannot reschedule an appointment that is ${a.status.replace('_', ' ')}`, 'invalid_transition');
    if (i.actor.type === 'customer') customerCutoff(biz, a, now);
    const svc = getService(db, biz.id, a.service_id);
    assertBookable(db, biz, svc, i.date, i.slot, i.actor, now, a.id);
    db.prepare('UPDATE appointments SET date = ?, slot = ?, slot_at = ?, updated_at = ? WHERE id = ?')
      .run(i.date, i.slot, zonedToEpoch(i.date, i.slot, biz.timezone), now, a.id);
    logEvent(db, { businessId: biz.id, actor: i.actor, action: 'appointment.reschedule', appointmentId: a.id, from: 'booked', to: 'booked', detail: { from: `${a.date} ${a.slot}`, to: `${i.date} ${i.slot}` } });
    return getAppointment(db, biz.id, a.id);
  }).immediate();
}

export function setAppointmentStatus(db: DB, i: { businessId: number; id: number; action: 'cancel' | 'no_show'; actor: Actor; now?: number }) {
  return db.transaction(() => {
    const now = i.now ?? Date.now();
    const biz = getBusiness(db, i.businessId)!;
    const a = getAppointment(db, biz.id, i.id);
    if (a.status !== 'booked') throw conflict(`This appointment is already ${a.status.replace('_', ' ')}`, 'invalid_transition');
    if (i.action === 'cancel' && i.actor.type === 'customer') customerCutoff(biz, a, now);
    const to = i.action === 'cancel' ? 'cancelled' : 'no_show';
    db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ? AND status = ?').run(to, now, a.id, 'booked');
    logEvent(db, { businessId: biz.id, actor: i.actor, action: `appointment.${i.action}`, appointmentId: a.id, from: 'booked', to });
    return getAppointment(db, biz.id, a.id);
  }).immediate();
}

/**
 * Arrival. The token is ordered at the slot time if the person is early or within the
 * grace period, otherwise at arrival time (treated like a walk-in).
 */
export function checkIn(db: DB, i: { businessId: number; id: number; actor: Actor; now?: number }) {
  return db.transaction(() => {
    const now = i.now ?? Date.now();
    const biz = getBusiness(db, i.businessId)!;
    const settings = parseSettings(biz.settings);
    const a = getAppointment(db, biz.id, i.id);
    if (a.status !== 'booked') throw conflict(`This appointment is already ${a.status.replace('_', ' ')}`, 'invalid_transition');
    if (a.date !== localParts(now, biz.timezone).date) throw bad('Check-in is only possible on the day of the appointment', 'wrong_day');
    if (i.actor.type === 'customer' && now < a.slot_at - settings.appointmentEarlyCheckinMin * 60_000) {
      throw bad(`Check-in opens ${settings.appointmentEarlyCheckinMin} minutes before your appointment`, 'too_early');
    }
    const late = now > a.slot_at + settings.appointmentLateGraceMin * 60_000;
    const token = createToken(db, {
      businessId: biz.id, serviceId: a.service_id, source: 'appointment', name: a.customer_name, phone: a.customer_phone,
      appointmentId: a.id, queueAt: late ? now : a.slot_at, actor: i.actor, now,
    });
    db.prepare(`UPDATE appointments SET status = 'checked_in', token_id = ?, updated_at = ? WHERE id = ?`).run(token.id, now, a.id);
    logEvent(db, { businessId: biz.id, actor: i.actor, action: 'appointment.check_in', appointmentId: a.id, tokenId: token.id, from: 'booked', to: 'checked_in', detail: { late } });
    return { appointment: getAppointment(db, biz.id, a.id), token };
  }).immediate();
}
