import { useEffect, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, fmtDate, post, todayIn, useAction, useApi } from '../lib';
import { Button, Card, Empty, ErrorState, Field, Input, Modal, PageHeader, Select, Spinner, StatusBadge, Table } from '../ui';
import { SlotPicker } from '../public/SlotPicker';
import { useSnapshot } from './common';
import { can, useMe } from './Shell';
import { CalendarArt } from '../art';

type Appt = { id: number; service_id: number; service_name: string; date: string; slot: string; status: string; customer_name: string | null; customer_phone: string | null; note: string | null; source: string; token_code: string | null; token_status: string | null };

export default function Appointments() {
  const { me } = useMe();
  const today = todayIn(me.business.timezone);
  const [date, setDate] = useState(today);
  const list = useApi<Appt[]>(`/api/staff/appointments?date=${date}`, { live: true });
  const snap = useSnapshot();
  const [creating, setCreating] = useState(false);
  const [moving, setMoving] = useState<Appt | null>(null);
  const { busy, run } = useAction();
  const manage = can(me, 'appointments.manage');
  const actOn = (a: Appt, action: string, body: unknown = {}, ok?: string) => run(() => post(`/api/staff/appointments/${a.id}/${action}`, body).then(() => list.reload()), ok);

  const counts = (st: string) => list.data?.filter((a) => a.status === st).length ?? 0;

  return (
    <>
      <PageHeader title="Appointments" sub={list.data ? `${list.data.length} on ${fmtDate(date)} · ${counts('booked')} to arrive · ${counts('checked_in')} checked in · ${counts('no_show')} no-show` : ''}
        actions={<>
          <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day"><ChevronLeft className="size-4" /></Button>
          <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" />
          <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, 1))} aria-label="Next day"><ChevronRight className="size-4" /></Button>
          {date !== today && <Button size="sm" onClick={() => setDate(today)}>Today</Button>}
          {manage && <Button variant="primary" onClick={() => setCreating(true)}><CalendarPlus className="size-4" />New appointment</Button>}
        </>} />
      <Card pad={false}>
        {!list.data ? (list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : <Spinner />) : (
          <Table head={['Time', 'Service', 'Name', 'Phone', 'Status', 'Token', '']} empty={!list.data.length && <Empty icon={<CalendarArt />} title="No appointments on this day" />}>
            {list.data.map((a) => (
              <tr key={a.id}>
                <td className="px-3 py-2.5 font-medium tabular">{a.slot}</td>
                <td className="px-3 py-2.5">{a.service_name}</td>
                <td className="px-3 py-2.5">{a.customer_name ?? '—'}{a.note && <span className="block text-xs text-zinc-500">{a.note}</span>}</td>
                <td className="px-3 py-2.5 tabular">{a.customer_phone ? <a className="underline" href={`tel:${a.customer_phone}`}>{a.customer_phone}</a> : '—'}</td>
                <td className="px-3 py-2.5"><StatusBadge status={a.status} /></td>
                <td className="px-3 py-2.5 font-mono">{a.token_code ?? ''}</td>
                <td className="px-3 py-2.5">
                  {manage && a.status === 'booked' && (
                    <div className="flex justify-end gap-1.5">
                      {a.date === today && <Button size="sm" variant="primary" busy={busy} onClick={() => actOn(a, 'checkin', {}, 'Checked in, token issued')}>Check in</Button>}
                      <Button size="sm" onClick={() => setMoving(a)}>Reschedule</Button>
                      {a.date <= today && <Button size="sm" busy={busy} onClick={() => actOn(a, 'no_show', {}, 'Marked no-show')}>No-show</Button>}
                      <Button size="sm" variant="danger" busy={busy} onClick={() => confirm('Cancel this appointment?') && actOn(a, 'cancel', {}, 'Cancelled')}>Cancel</Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      {snap.data && <NewAppointment open={creating} onClose={() => setCreating(false)} services={snap.data.services.filter((s) => s.active)} today={today} onDone={(d) => { setDate(d); list.reload(); }} />}
      {moving && <Reschedule appt={moving} today={today} onClose={() => setMoving(null)} onDone={() => list.reload()} />}
    </>
  );
}

function NewAppointment({ open, onClose, services, today, onDone }: { open: boolean; onClose: () => void; services: { id: number; name: string; appointments: number }[]; today: string; onDone: (date: string) => void }) {
  const bookable = services.filter((s) => s.appointments);
  const [serviceId, setServiceId] = useState(0);
  const [date, setDate] = useState(today);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const { busy, run } = useAction();
  const sid = serviceId || bookable[0]?.id;
  useEffect(() => setSlot(null), [date, sid]);
  return (
    <Modal open={open} onClose={onClose} title="New appointment" wide footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!slot} busy={busy} onClick={() => run(async () => {
        await post('/api/staff/appointments', { serviceId: sid, date, slot, name: name || null, phone: phone || null, note: note || null });
        onDone(date); onClose(); setName(''); setPhone(''); setNote(''); setSlot(null);
      }, 'Appointment booked')}>Book {slot ? `${fmtDate(date)} ${slot}` : ''}</Button>
    </>}>
      <div className="space-y-4">
        <Field label="Service"><Select value={sid} onChange={(e) => setServiceId(Number(e.target.value))}>{bookable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        {sid ? <SlotPicker today={today} days={60} date={date} setDate={setDate} slot={slot} setSlot={setSlot} slotsUrl={(d) => `/api/staff/slots?serviceId=${sid}&date=${d}`} /> : <p className="text-sm text-zinc-500">No services take appointments. Enable “Appointments” on a service in Settings.</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
          <Field label="Mobile"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={20} /></Field>
          <Field label="Booking note (optional, non-medical)" className="sm:col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. fasting sample" /></Field>
        </div>
      </div>
    </Modal>
  );
}

function Reschedule({ appt, today, onClose, onDone }: { appt: Appt; today: string; onClose: () => void; onDone: () => void }) {
  const [date, setDate] = useState(appt.date);
  const [slot, setSlot] = useState<string | null>(null);
  const { busy, run } = useAction();
  useEffect(() => setSlot(null), [date]);
  return (
    <Modal open onClose={onClose} title={`Reschedule · ${appt.customer_name ?? appt.service_name}`} wide footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!slot} busy={busy} onClick={() => run(async () => { await post(`/api/staff/appointments/${appt.id}/reschedule`, { date, slot }); onDone(); onClose(); }, 'Rescheduled')}>Move to {slot ?? '…'}</Button>
    </>}>
      <p className="mb-3 text-sm text-zinc-600">Currently {fmtDate(appt.date)} at {appt.slot}.</p>
      <SlotPicker today={today} days={60} date={date} setDate={setDate} slot={slot} setSlot={setSlot} slotsUrl={(d) => `/api/staff/slots?serviceId=${appt.service_id}&date=${d}`} />
    </Modal>
  );
}
