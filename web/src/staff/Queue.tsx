import { useMemo, useState } from 'react';
import { ChevronRight, Flag, Printer, Search, Ticket } from 'lucide-react';
import { fmtMin, fmtTime, post, useAction } from '../lib';
import { Badge, Button, Card, Empty, ErrorState, Field, Input, PageHeader, Select, Spinner, StatusBadge, Table, Tabs, cx } from '../ui';
import { SOURCE_LABEL, TokenModal, useSnapshot, type Tok } from './common';
import { can, useMe } from './Shell';
import { QR, printSlip, useBaseUrl } from './qr';
import { SlipArt } from '../art';

type View = 'active' | 'skipped' | 'done' | 'all';
const VIEW: Record<View, string[]> = { active: ['waiting', 'called', 'serving'], skipped: ['skipped'], done: ['completed', 'cancelled', 'no_show'], all: [] };

export default function Queue() {
  const { me } = useMe();
  const { data: s, error, reload } = useSnapshot();
  const [view, setView] = useState<View>('active');
  const [svc, setSvc] = useState(0);
  const [counter, setCounter] = useState(0);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  const rows = useMemo(() => (s?.tokens ?? []).filter((t) =>
    (!VIEW[view].length || VIEW[view].includes(t.status)) && (!svc || t.service_id === svc) && (!counter || t.counter_id === counter) &&
    (!q || [t.code, t.customer_name, t.customer_phone].some((x) => x?.toLowerCase().includes(q.toLowerCase().trim())))), [s, view, svc, counter, q]);

  if (!s) return error ? <ErrorState error={error} onRetry={reload} /> : <Spinner />;
  const counts = (v: View) => s.tokens.filter((t) => !VIEW[v].length || VIEW[v].includes(t.status)).length;
  const selected = s.tokens.find((t) => t.id === open) ?? null;

  return (
    <>
      <PageHeader title="Reception" sub={`${s.stats.waiting} waiting · ${s.stats.called + s.stats.serving} with staff · ${s.stats.completed} done today`} />
      <div className="grid gap-6 xl:grid-cols-[22rem_1fr]">
        {can(me, 'queue.create') && <NewToken snap={s} onIssued={reload} />}
        <Card pad={false} className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 p-3">
            <Tabs value={view} onChange={setView} items={[
              { value: 'active', label: <>Active <span className="text-zinc-400">{counts('active')}</span></> },
              { value: 'skipped', label: <>Skipped <span className="text-zinc-400">{counts('skipped')}</span></> },
              { value: 'done', label: <>Closed <span className="text-zinc-400">{counts('done')}</span></> },
              { value: 'all', label: 'All' },
            ]} />
            <div className="ml-auto flex flex-wrap gap-2">
              <Select value={svc} onChange={(e) => setSvc(Number(e.target.value))} className="w-40" aria-label="Filter by service">
                <option value={0}>All services</option>{s.services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
              <Select value={counter} onChange={(e) => setCounter(Number(e.target.value))} className="w-36" aria-label="Filter by counter">
                <option value={0}>All counters</option>{s.counters.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </Select>
              <label className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Token, name, phone" className="w-44 pl-8" aria-label="Search tokens" />
              </label>
            </div>
          </div>
          <Table head={['Token', 'Service', 'Status', 'Name', view === 'active' ? 'Est. wait' : 'Called', 'Counter', '']}
            empty={!rows.length && <Empty icon={<SlipArt />} title={view === 'active' ? 'No one in the queue' : 'Nothing here'}>{view === 'active' && 'Issue a token on the left, or let patients join by scanning the QR code.'}</Empty>}>
            {rows.map((t) => (
              <tr key={t.id} className={cx('cursor-pointer hover:bg-zinc-100', t.status === 'called' && 'bg-brand-50')} onClick={() => setOpen(t.id)}>
                <td className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">{t.code}{t.priority > 0 && <Flag className="ml-1 inline size-3.5 text-orange-500" aria-label={`Priority: ${t.priority_reason}`} />}</td>
                <td className="px-3 py-2.5">{s.services.find((x) => x.id === t.service_id)?.name}</td>
                <td className="px-3 py-2.5"><StatusBadge status={t.status} /></td>
                <td className="px-3 py-2 max-w-44"><span className="block truncate">{t.customer_name ?? <span className="text-zinc-400">No name</span>}</span><span className="block text-xs text-zinc-500">{SOURCE_LABEL[t.source]}</span></td>
                <td className="px-3 py-2.5 tabular whitespace-nowrap">{t.status === 'waiting' ? fmtMin(t.estimateMin) : fmtTime(t.called_at)}</td>
                <td className="px-3 py-2.5 whitespace-nowrap">{s.counters.find((c) => c.id === t.counter_id)?.name ?? ''}</td>
                <td className="py-2 pr-2 text-right"><button type="button" aria-label={`Manage ${t.code}`} className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-200 hover:text-zinc-900"><ChevronRight className="size-4" /></button></td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
      <TokenModal token={selected} snap={s} me={me} onClose={() => setOpen(null)} onChanged={reload} />
    </>
  );
}

function NewToken({ snap, onIssued }: { snap: NonNullable<ReturnType<typeof useSnapshot>['data']>; onIssued: () => void }) {
  const { me } = useMe();
  const services = snap.services.filter((x) => x.active);
  const [serviceId, setServiceId] = useState(0);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [prio, setPrio] = useState('');
  const [reason, setReason] = useState('');
  const [issued, setIssued] = useState<(Tok & { serviceName: string }) | null>(null);
  const { busy, run } = useAction();
  const { base, isLocalOnly } = useBaseUrl();
  const sid = serviceId || services[0]?.id;

  const issue = () => run(async () => {
    const t = await post<Tok>('/api/staff/tokens', { serviceId: sid, name: name || null, phone: phone || null, priorityKey: prio || null, priorityReason: reason || null });
    setIssued({ ...t, serviceName: services.find((x) => x.id === sid)?.name ?? '' });
    setName(''); setPhone(''); setPrio(''); setReason('');
    onIssued();
  }, 'Token issued');

  const trackUrl = issued ? `${base}/t/${issued.public_id}` : '';

  return (
    <div className="space-y-4">
      <Card title="New walk-in token">
        {services.length === 0 ? <p className="text-sm text-zinc-500">No active services. Add one in Settings.</p> : (
          <form onSubmit={(e) => { e.preventDefault(); issue(); }} className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              {services.map((x) => (
                <button type="button" key={x.id} onClick={() => setServiceId(x.id)} aria-pressed={sid === x.id}
                  className={cx('rounded-lg px-3 py-2.5 text-left text-sm ring-1 transition-colors', sid === x.id ? 'bg-brand-50 text-zinc-950 ring-2 ring-brand-700' : 'bg-white ring-zinc-200 hover:ring-zinc-400')}>
                  <span className="block font-medium leading-tight">{x.name}</span>
                  <span className={cx('text-xs', sid === x.id ? 'text-brand-100' : 'text-zinc-500')}>{x.waiting} waiting</span>
                </button>
              ))}
            </div>
            <Field label="Name (optional)"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
            <Field label="Mobile (optional)"><Input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={20} /></Field>
            {can(me, 'queue.prioritize') && (
              <div className="grid grid-cols-2 gap-2">
                <Field label="Priority"><Select value={prio} onChange={(e) => setPrio(e.target.value)}><option value="">Normal</option>{snap.settings.priorityCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</Select></Field>
                {prio && <Field label="Note"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="optional" /></Field>}
              </div>
            )}
            <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}><Ticket className="size-5" />Issue token</Button>
          </form>
        )}
      </Card>

      {issued && (
        <Card title="Just issued" actions={<Button size="sm" onClick={printSlip}><Printer className="size-4" />Print slip</Button>}>
          <div key={issued.code} className="slip-out flex items-center gap-4">
            <QR value={trackUrl} size={112} />
            <div>
              <p className="led text-4xl">{issued.code}</p>
              <p className="text-sm text-zinc-600">{issued.serviceName}</p>
              {issued.priority > 0 && <Badge className="mt-1 bg-orange-50 text-orange-800 ring-orange-200">{issued.priority_reason}</Badge>}
              <p className="mt-1 text-xs text-zinc-500">Patient scans to track their turn.</p>
            </div>
          </div>
          {isLocalOnly && <p className="mt-2 text-xs text-amber-700">This QR points to “localhost”. Open QueueLess using the computer's network address so phones can reach it.</p>}
          <div className="print-area p-2 text-center font-sans text-black">
            <p className="text-sm font-semibold">{me.business.name}</p>
            <p className="text-xs">{issued.serviceName}</p>
            <p className="my-1 font-mono text-5xl font-bold">{issued.code}</p>
            <QR value={trackUrl} size={150} className="mx-auto" />
            <p className="text-xs">Scan to see your turn live</p>
            <p className="text-[10px]">{new Date(issued.created_at).toLocaleString()}</p>
          </div>
        </Card>
      )}
    </div>
  );
}
