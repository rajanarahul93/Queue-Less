import { afterEach, describe, expect, it } from 'vitest';
import { makeApp } from './helpers.ts';
import { addDays, localParts } from '../server/time.ts';
import { checkIn, book } from '../server/appointments.ts';

let close: (() => Promise<void>) | null = null;
afterEach(async () => { await close?.(); close = null; });

async function setup(capacity = 1) {
  const t = await makeApp();
  close = () => t.app.close();
  const ws = await t.workspace();
  const cfg = (await t.call('GET', '/api/admin/config', undefined, ws.cookie)).json;
  await t.call('PUT', `/api/admin/services/${ws.serviceId}`, { ...cfg.services[0], walkins: true, online_join: true, appointments: true, active: true, slot_capacity: capacity, slot_minutes: 15 }, ws.cookie);
  const tomorrow = addDays(localParts(Date.now(), 'Asia/Kolkata').date, 1);
  return { ...t, ws, tomorrow };
}

describe('appointments', () => {
  it('lists slots and prevents double booking at capacity 1', async () => {
    const { call, ws, tomorrow } = await setup(1);
    const slots = (await call('GET', `/api/public/b/${ws.slug}/slots?serviceId=${ws.serviceId}&date=${tomorrow}`)).json;
    expect(slots[0]).toEqual({ slot: '00:00', capacity: 1, remaining: 1 });
    const first = await call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date: tomorrow, slot: '10:00', phone: '9876543210' });
    expect(first.status).toBe(200);
    const second = await call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date: tomorrow, slot: '10:00', phone: '9876500000' });
    expect(second.json.code).toBe('slot_full');
    const after = (await call('GET', `/api/public/b/${ws.slug}/slots?serviceId=${ws.serviceId}&date=${tomorrow}`)).json;
    expect(after.find((s: any) => s.slot === '10:00').remaining).toBe(0);
  });

  it('allows up to capacity and blocks the same phone booking twice that day', async () => {
    const { call, ws, tomorrow } = await setup(2);
    const b = (phone: string, slot = '10:00') => call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date: tomorrow, slot, phone });
    expect((await b('9000000001')).status).toBe(200);
    expect((await b('9000000002')).status).toBe(200);
    expect((await b('9000000003')).json.code).toBe('slot_full');
    expect((await b('9000000001', '11:00')).json.code).toBe('duplicate_booking');
  });

  it('rejects slots that are not on the schedule, in the past, or too far ahead', async () => {
    const { call, ws, tomorrow } = await setup();
    const b = (date: string, slot: string) => call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date, slot, phone: '9000000001' });
    expect((await b(tomorrow, '10:07')).json.code).toBe('slot_unavailable');
    expect((await b(addDays(tomorrow, -3), '10:00')).status).toBe(400);
    expect((await b(addDays(tomorrow, 60), '10:00')).json.code).toBe('too_far_ahead');
  });

  it('reschedules into a free slot, frees the old one, and cancels', async () => {
    const { call, ws, tomorrow } = await setup(1);
    const a = (await call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date: tomorrow, slot: '10:00', phone: '9000000001' })).json;
    await call('POST', `/api/public/b/${ws.slug}/book`, { serviceId: ws.serviceId, date: tomorrow, slot: '11:00', phone: '9000000002' });
    expect((await call('POST', `/api/public/a/${a.publicId}/reschedule`, { date: tomorrow, slot: '11:00' })).json.code).toBe('slot_full');
    const moved = (await call('POST', `/api/public/a/${a.publicId}/reschedule`, { date: tomorrow, slot: '12:00' })).json;
    expect(moved.slot).toBe('12:00');
    const slots = (await call('GET', `/api/public/b/${ws.slug}/slots?serviceId=${ws.serviceId}&date=${tomorrow}`)).json;
    expect(slots.find((s: any) => s.slot === '10:00').remaining).toBe(1);
    expect((await call('POST', `/api/public/a/${a.publicId}/cancel`)).json.status).toBe('cancelled');
    expect((await call('POST', `/api/public/a/${a.publicId}/cancel`)).json.code).toBe('invalid_transition');
  });

  it('check-in only on the day; creates a token ordered at the slot time', async () => {
    const { db, call, ws, tomorrow } = await setup(1);
    const a = (await call('POST', `/api/staff/appointments`, { serviceId: ws.serviceId, date: tomorrow, slot: '10:00', name: 'Meena' }, ws.cookie)).json;
    expect((await call('POST', `/api/staff/appointments/${a.id}/checkin`, {}, ws.cookie)).json.code).toBe('wrong_day');

    // Simulate the day itself by checking in "now" = 20 minutes before the slot.
    const slotAt = a.slot_at as number;
    const r = checkIn(db, { businessId: ws.businessId, id: a.id, actor: { type: 'system' }, now: slotAt - 20 * 60_000 });
    expect(r.appointment.status).toBe('checked_in');
    expect(r.token.source).toBe('appointment');
    expect(r.token.queue_at).toBe(slotAt);

    // A second appointment checking in 30 minutes late is ordered at arrival time.
    const late = book(db, { businessId: ws.businessId, serviceId: ws.serviceId, date: tomorrow, slot: '11:00', actor: { type: 'system' }, now: slotAt - 86_400_000 });
    const lr = checkIn(db, { businessId: ws.businessId, id: late.id, actor: { type: 'system' }, now: late.slot_at + 30 * 60_000 });
    expect(lr.token.queue_at).toBe(late.slot_at + 30 * 60_000);
  });

  it('completing the token completes the appointment; no-show is tracked', async () => {
    const { db, call, ws } = await setup(1);
    const today = localParts(Date.now(), 'Asia/Kolkata').date;
    const slots = (await call('GET', `/api/staff/slots?serviceId=${ws.serviceId}&date=${today}`, undefined, ws.cookie)).json;
    if (slots.length < 2) return; // too close to midnight IST to have future slots today
    const a = (await call('POST', `/api/staff/appointments`, { serviceId: ws.serviceId, date: today, slot: slots[0].slot }, ws.cookie)).json;
    const b = (await call('POST', `/api/staff/appointments`, { serviceId: ws.serviceId, date: today, slot: slots[1].slot }, ws.cookie)).json;
    const ci = (await call('POST', `/api/staff/appointments/${a.id}/checkin`, {}, ws.cookie)).json;
    await call('POST', `/api/staff/counters/${ws.counterId}/open`, { open: true }, ws.cookie);
    await call('POST', `/api/staff/counters/${ws.counterId}/next`, {}, ws.cookie);
    await call('POST', `/api/staff/tokens/${ci.token.id}/start`, {}, ws.cookie);
    await call('POST', `/api/staff/tokens/${ci.token.id}/complete`, {}, ws.cookie);
    await call('POST', `/api/staff/appointments/${b.id}/no_show`, {}, ws.cookie);
    const list = (await call('GET', `/api/staff/appointments?date=${today}`, undefined, ws.cookie)).json;
    expect(list.map((x: any) => x.status)).toEqual(['completed', 'no_show']);
    void db;
  });
});
