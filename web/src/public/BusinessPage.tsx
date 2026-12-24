import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { CalendarDays, Clock, MapPin, Phone, Users, ArrowLeft, Ticket } from 'lucide-react';
import { fmtDate, fmtMin, post, useAction, useApi, watchBusiness, WEEKDAYS } from '../lib';
import { Badge, Button, Card, ConnectionPill, ErrorState, Field, Input, Logo, Spinner, cx } from '../ui';

export type PublicBusiness = {
  slug: string; name: string; about: string; address: string; phone: string; logo: string | null; timezone: string;
  isOpen: boolean; onBreak: boolean; today: any;
  hours: { weekday: number; open_time: string | null; close_time: string | null; break_start: string | null; break_end: string | null }[];
  holidays: { date: string; name: string }[];
  services: { id: number; name: string; description: string; avgMin: number; onlineJoin: boolean; appointments: boolean; waiting: number; estimateMin: number | null; counterOpen: boolean; full: boolean }[];
  policy: { requireName: boolean; requirePhone: boolean; joinOnlyWhenOpen: boolean; bookingDaysAhead: number };
};

export function rememberToken(pid: string, code: string, name: string) {
  const list = JSON.parse(localStorage.getItem('ql_my_tokens') ?? '[]');
  localStorage.setItem('ql_my_tokens', JSON.stringify([{ pid, code, name, at: Date.now() }, ...list].slice(0, 10)));
}

export function OpenBadge({ b }: { b: Pick<PublicBusiness, 'isOpen' | 'onBreak' | 'today'> }) {
  if (b.onBreak) return <Badge className="bg-amber-50 text-amber-800 ring-amber-200">On break until {b.today.breakEnd}</Badge>;
  if (b.isOpen) return <Badge className="bg-emerald-50 text-emerald-800 ring-emerald-200">Open · closes {b.today.closeTime}</Badge>;
  return <Badge className="bg-zinc-100 text-zinc-600 ring-zinc-200">{b.today?.holiday ? `Closed · ${b.today.holiday}` : 'Closed now'}</Badge>;
}

export default function BusinessPage() {
  const { slug = '' } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  useEffect(() => watchBusiness(slug), [slug]);
  const { data: b, error, reload, syncedAt } = useApi<PublicBusiness>(`/api/public/b/${slug}`, { live: true, cacheKey: `ql_biz_${slug}` });
  const [joining, setJoining] = useState<number | null>(Number(sp.get('service')) || null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { busy, run } = useAction();

  if (!b) return error ? <div className="mx-auto max-w-lg p-4"><ErrorState error={error} onRetry={reload} /></div> : <Spinner />;
  const svc = b.services.find((s) => s.id === joining);
  const canJoin = (s: PublicBusiness['services'][0]) => s.onlineJoin && !s.full && (b.isOpen || !b.policy.joinOnlyWhenOpen);

  const join = () => run(async () => {
    const r = await post(`/api/public/b/${slug}/join`, { serviceId: joining, name: name || null, phone: phone || null });
    rememberToken(r.publicId, r.code, b.name);
    nav(`/t/${r.publicId}`);
  });

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-4">
      <div className="mb-4 flex items-center justify-between">
        <Link to="/" className="inline-flex items-center gap-1 text-sm text-zinc-500"><ArrowLeft className="size-4" />Search</Link>
        <ConnectionPill syncedAt={syncedAt} />
      </div>

      <header className="mb-5 flex items-start gap-3">
        <Logo src={b.logo} name={b.name} size="lg" />
        <div className="min-w-0">
          <h1 className="text-xl font-semibold leading-tight">{b.name}</h1>
          <div className="mt-1"><OpenBadge b={b} /></div>
        </div>
      </header>
      {b.about && <p className="mb-4 text-sm text-zinc-600 whitespace-pre-line">{b.about}</p>}
      <div className="mb-6 space-y-1.5 text-sm text-zinc-600">
        {b.address && <p className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-zinc-400" />{b.address}</p>}
        {b.phone && <p className="flex gap-2"><Phone className="mt-0.5 size-4 shrink-0 text-zinc-400" /><a href={`tel:${b.phone}`} className="underline">{b.phone}</a></p>}
      </div>

      {svc ? (
        <Card title={<>Join queue · {svc.name}</>}>
          <div className="mb-4 flex gap-4 text-sm">
            <span className="flex items-center gap-1.5"><Users className="size-4 text-zinc-400" />{svc.waiting} waiting</span>
            <span className="flex items-center gap-1.5"><Clock className="size-4 text-zinc-400" />{svc.counterOpen ? `about ${fmtMin(svc.estimateMin)}` : 'no counter open yet'}</span>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); join(); }} className="space-y-3">
            <Field label={b.policy.requireName ? 'Your name' : 'Your name (optional)'} hint="Shown only to staff, never on the waiting-room screen.">
              <Input value={name} onChange={(e) => setName(e.target.value)} required={b.policy.requireName} maxLength={80} autoComplete="name" />
            </Field>
            <Field label={b.policy.requirePhone ? 'Mobile number' : 'Mobile number (optional)'} hint="Only so the clinic can reach you if needed. Not shared.">
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} required={b.policy.requirePhone} inputMode="tel" autoComplete="tel" maxLength={20} />
            </Field>
            <div className="flex gap-2 pt-1">
              <Button variant="ghost" onClick={() => setJoining(null)}>Back</Button>
              <Button type="submit" variant="primary" size="lg" className="flex-1" busy={busy} disabled={!canJoin(svc)}><Ticket className="size-5" />Get my token</Button>
            </div>
            {!canJoin(svc) && <p className="text-sm text-amber-700">{svc.full ? 'This queue is full right now.' : !svc.onlineJoin ? 'Please join at the reception desk.' : 'The queue is closed now.'}</p>}
          </form>
        </Card>
      ) : (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Services</h2>
          {b.services.length === 0 && <p className="text-sm text-zinc-500">No services are available right now.</p>}
          {b.services.map((s) => (
            <div key={s.id} className="rounded-xl bg-white p-4 ring-1 ring-zinc-200">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-medium">{s.name}</p>
                  {s.description && <p className="mt-0.5 text-sm text-zinc-500">{s.description}</p>}
                </div>
                <div className="text-right text-sm tabular">
                  <p className="font-semibold">{s.waiting} waiting</p>
                  <p className="text-zinc-500">{s.counterOpen ? `~${fmtMin(s.estimateMin)}` : 'not started'}</p>
                </div>
              </div>
              <div className="mt-3 flex gap-2">
                {s.onlineJoin && <Button variant="primary" className="flex-1" disabled={!canJoin(s)} onClick={() => setJoining(s.id)}><Ticket className="size-4" />{s.full ? 'Queue full' : canJoin(s) ? 'Join queue' : 'Closed'}</Button>}
                {s.appointments && <Link to={`/b/${slug}/book?service=${s.id}`} className="flex-1"><Button className="w-full"><CalendarDays className="size-4" />Book a time</Button></Link>}
              </div>
            </div>
          ))}
          <p className="text-xs text-zinc-500">Waiting times are estimates based on today’s queue and recent visits. They can change.</p>
        </div>
      )}

      <section className="mt-8">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-zinc-500">Opening hours</h2>
        <div className="rounded-xl bg-white ring-1 ring-zinc-200 divide-y divide-zinc-100 text-sm">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const h = b.hours.find((x) => x.weekday === d);
            const isToday = new Date().getDay() === d;
            return (
              <div key={d} className={cx('flex justify-between px-4 py-2', isToday && 'bg-brand-50 font-medium')}>
                <span>{WEEKDAYS[d]}</span>
                <span className="tabular text-zinc-700">{h?.open_time ? `${h.open_time}–${h.close_time}${h.break_start ? ` (break ${h.break_start}–${h.break_end})` : ''}` : 'Closed'}</span>
              </div>
            );
          })}
        </div>
        {b.holidays.length > 0 && <p className="mt-2 text-sm text-zinc-600">Upcoming closures: {b.holidays.map((h) => `${fmtDate(h.date)}${h.name ? ` (${h.name})` : ''}`).join(', ')}</p>}
      </section>
    </div>
  );
}
