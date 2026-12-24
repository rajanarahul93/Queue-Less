import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArrowLeft, CalendarCheck } from 'lucide-react';
import { post, todayIn, useAction, useApi, watchBusiness, fmtDate } from '../lib';
import { Button, Card, ErrorState, Field, Input, Select, Spinner } from '../ui';
import type { PublicBusiness } from './BusinessPage';
import { SlotPicker } from './SlotPicker';

export default function BookPage() {
  const { slug = '' } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  useEffect(() => watchBusiness(slug), [slug]);
  const { data: b, error, reload } = useApi<PublicBusiness>(`/api/public/b/${slug}`);
  const [serviceId, setServiceId] = useState<number>(Number(sp.get('service')) || 0);
  const [date, setDate] = useState('');
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const { busy, run } = useAction();

  const bookable = b?.services.filter((s) => s.appointments) ?? [];
  useEffect(() => { if (b && !date) setDate(todayIn(b.timezone)); }, [b, date]);
  useEffect(() => { if (!serviceId && bookable[0]) setServiceId(bookable[0].id); }, [bookable, serviceId]);
  useEffect(() => setSlot(null), [date, serviceId]);

  if (!b) return error ? <div className="mx-auto max-w-lg p-4"><ErrorState error={error} onRetry={reload} /></div> : <Spinner />;

  const submit = () => run(async () => {
    const a = await post(`/api/public/b/${slug}/book`, { serviceId, date, slot, name: name || null, phone });
    nav(`/a/${a.publicId}`);
  });

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-4">
      <Link to={`/b/${slug}`} className="mb-4 inline-flex items-center gap-1 text-sm text-zinc-500"><ArrowLeft className="size-4" />{b.name}</Link>
      <h1 className="mb-4 text-xl font-semibold">Book an appointment</h1>
      {!bookable.length ? <p className="text-sm text-zinc-600">This business is not taking online appointments.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4">
          <Card>
            <Field label="Service">
              <Select value={serviceId} onChange={(e) => setServiceId(Number(e.target.value))}>
                {bookable.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
          </Card>
          {date && serviceId > 0 && (
            <Card title="Choose a time">
              <SlotPicker today={todayIn(b.timezone)} days={b.policy.bookingDaysAhead} date={date} setDate={setDate} slot={slot} setSlot={setSlot}
                slotsUrl={(d) => `/api/public/b/${slug}/slots?serviceId=${serviceId}&date=${d}`} />
            </Card>
          )}
          {slot && (
            <Card title={`Your details · ${fmtDate(date)} at ${slot}`}>
              <div className="space-y-3">
                <Field label={b.policy.requireName ? 'Name' : 'Name (optional)'}><Input value={name} onChange={(e) => setName(e.target.value)} required={b.policy.requireName} maxLength={80} autoComplete="name" /></Field>
                <Field label="Mobile number" hint="Used only by the clinic to reach you about this appointment.">
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} required inputMode="tel" autoComplete="tel" maxLength={20} />
                </Field>
                <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}><CalendarCheck className="size-5" />Confirm booking</Button>
              </div>
            </Card>
          )}
        </form>
      )}
    </div>
  );
}
