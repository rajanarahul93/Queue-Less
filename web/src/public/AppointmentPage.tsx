import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, CalendarDays, MapPin, Ticket } from 'lucide-react';
import { fmtDate, post, todayIn, useAction, useApi, watchBusiness } from '../lib';
import { Button, Card, ErrorState, Spinner, StatusBadge } from '../ui';
import { SlotPicker } from './SlotPicker';
import { rememberToken } from './BusinessPage';
import type { CSSProperties } from 'react';

type ApptView = {
  publicId: string; date: string; slot: string; slotAt: number; status: string; isToday: boolean;
  service: { id: number; name: string }; token: { publicId: string; code: string; status: string } | null;
  business: { name: string; slug: string; phone: string; address: string };
  policy: { cancelCutoffMin: number; earlyCheckinMin: number; lateGraceMin: number };
};

export default function AppointmentPage() {
  const { pid = '' } = useParams();
  const { data: a, error, reload } = useApi<ApptView>(`/api/public/a/${pid}`, { live: true, cacheKey: `ql_appt_${pid}` });
  const biz = useApi<{ timezone: string; policy: { bookingDaysAhead: number } }>(a ? `/api/public/b/${a.business.slug}` : null);
  const { busy, run } = useAction();
  const [moving, setMoving] = useState(false);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState<string | null>(null);
  useEffect(() => { if (a) watchBusiness(a.business.slug); }, [a?.business.slug]);

  if (!a) return error ? <div className="mx-auto max-w-lg p-4"><ErrorState error={error} onRetry={reload} /></div> : <Spinner />;
  const act = (action: string, body?: unknown, ok?: string) => run(async () => {
    const r = await post<ApptView>(`/api/public/a/${pid}/${action}`, body);
    if (r.token) rememberToken(r.token.publicId, r.token.code, r.business.name);
    await reload();
    setMoving(false);
    return r;
  }, ok);

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-4">
      <Link to={`/b/${a.business.slug}`} className="mb-4 inline-flex items-center gap-1 text-sm text-zinc-500"><ArrowLeft className="size-4" />{a.business.name}</Link>
      <div className="rounded-2xl bg-white p-6 text-center ring-1 ring-zinc-200">
        {a.status === 'booked' && (
          <svg viewBox="0 0 24 24" className="pop mx-auto mb-2 size-10 text-emerald-600" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10" /><path className="draw" style={{ '--len': 14 } as CSSProperties} d="m8 12 3 3 5-6" />
          </svg>
        )}
        <p className="text-sm text-zinc-500">{a.service.name}</p>
        <p className="mt-1 text-2xl font-semibold">{fmtDate(a.date)} · {a.slot}</p>
        <div className="mt-2"><StatusBadge status={a.status} /></div>
        {a.business.address && <p className="mt-3 flex items-center justify-center gap-1.5 text-sm text-zinc-600"><MapPin className="size-4" />{a.business.address}</p>}
      </div>

      {a.token && (
        <Link to={`/t/${a.token.publicId}`} className="mt-4 flex items-center justify-between rounded-xl bg-brand-700 p-4 text-white">
          <span className="flex items-center gap-2"><Ticket className="size-5" />Your token <span className="font-mono text-xl font-bold">{a.token.code}</span></span>
          <span className="text-sm underline">Track it</span>
        </Link>
      )}

      {a.status === 'booked' && (
        <div className="mt-4 space-y-2">
          {a.isToday && <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => act('checkin', {}, 'Checked in. You are in the queue.')}>Check in: I have arrived</Button>}
          {a.isToday && <p className="text-center text-xs text-zinc-500">Check-in opens {a.policy.earlyCheckinMin} min before your time. Arriving more than {a.policy.lateGraceMin} min late puts you in the queue at arrival time.</p>}
          <div className="flex gap-2">
            <Button className="flex-1" onClick={() => { setMoving(!moving); setDate(a.date); setSlot(null); }}><CalendarDays className="size-4" />Change time</Button>
            <Button variant="danger" className="flex-1" busy={busy} onClick={() => confirm('Cancel this appointment?') && act('cancel', {}, 'Appointment cancelled')}>Cancel</Button>
          </div>
          <p className="text-center text-xs text-zinc-500">Changes are possible up to {a.policy.cancelCutoffMin} minutes before. Save this page to come back to it.</p>
        </div>
      )}

      {moving && biz.data && (
        <Card className="mt-4" title="Pick a new time">
          <SlotPicker today={todayIn(biz.data.timezone)} days={biz.data.policy.bookingDaysAhead} date={date} setDate={setDate} slot={slot} setSlot={setSlot}
            slotsUrl={(d) => `/api/public/b/${a.business.slug}/slots?serviceId=${a.service.id}&date=${d}`} />
          <Button variant="primary" className="mt-3 w-full" disabled={!slot} busy={busy} onClick={() => act('reschedule', { date, slot }, 'Appointment moved')}>Move to {slot ?? '…'}</Button>
        </Card>
      )}
      {a.business.phone && <p className="mt-6 text-center text-sm text-zinc-500">Questions? Call <a className="underline" href={`tel:${a.business.phone}`}>{a.business.phone}</a></p>}
    </div>
  );
}
