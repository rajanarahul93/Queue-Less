import { Link } from 'react-router';
import { Clock } from 'lucide-react';
import { fmtDate, fmtMin } from '../lib';
import { Card, Empty, ErrorState, PageHeader, Spinner, Stat, StatusBadge, Table, cx } from '../ui';
import { useSnapshot } from './common';
import { useMe } from './Shell';
import { BoardArt } from '../art';

export default function Dashboard() {
  const { me } = useMe();
  const { data: s, error, reload } = useSnapshot();
  if (!s) return error ? <ErrorState error={error} onRetry={reload} /> : <Spinner />;
  const st = s.stats;
  const openCounters = s.counters.filter((c) => c.is_open).length;

  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening'}, ${me.user.name.split(' ')[0]}`}
        sub={<>{fmtDate(s.date)} · {s.onBreak ? `On break until ${s.today.breakEnd}` : s.isOpen ? `Open until ${s.today.closeTime}` : s.today?.holiday ? `Closed (${s.today.holiday})` : 'Closed now'}</>} />

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-200 ring-1 ring-zinc-200 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Customers today" value={st.total} />
        <Stat label="Waiting" value={st.waiting} />
        <Stat label="Being served" value={st.called + st.serving} tone="sky" sub={`${st.called} called · ${st.serving} in service`} />
        <Stat label="Completed" value={st.completed} tone="emerald" />
        <Stat label="Cancelled" value={st.cancelled} />
        <Stat label="No-shows" value={st.noShow} tone="red" />
        <Stat label="Avg wait" value={fmtMin(st.avgWaitMin)} sub="join → called" />
        <Stat label="Avg service" value={fmtMin(st.avgServiceMin)} sub={`Workload queued: ${fmtMin(st.workloadMin)}`} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card title="Queues by service" pad={false}>
          {s.services.filter((x) => x.active).length === 0 ? <Empty icon={<BoardArt />} title="No active services">Add services in Settings.</Empty> : (
            <Table head={['Service', 'Waiting', 'Counters open', 'Avg visit', 'A new arrival waits']}>
              {s.services.filter((x) => x.active).map((v) => (
                <tr key={v.id}>
                  <td className="px-3 py-2.5 font-medium">{v.name} <span className="text-xs text-zinc-400">{v.prefix}</span></td>
                  <td className="px-3 py-2.5 tabular">{v.waiting}</td>
                  <td className="px-3 py-2.5 tabular">{v.openCounters || <span className="text-amber-700">none</span>}</td>
                  <td className="px-3 py-2.5 tabular whitespace-nowrap" title={v.historySamples ? `Learned from ${v.historySamples} recent visits` : 'Configured value (no history yet)'}>{fmtMin(v.avgMin)}{v.historySamples ? '' : '*'}</td>
                  <td className="px-3 py-2.5 tabular whitespace-nowrap">{v.openCounters ? fmtMin(v.nextEstimateMin) : '—'}</td>
                </tr>
              ))}
            </Table>
          )}
          <p className="px-3 py-2 text-xs text-zinc-500">* Configured duration, replaced by real averages as visits are completed.</p>
        </Card>

        <Card title={`Counters · ${openCounters} open`} pad={false} actions={<Link to="/app/counter" className="text-sm text-brand-700 hover:underline">Open my counter</Link>}>
          {s.counters.length === 0 ? <Empty icon={<BoardArt />} title="No counters yet">Add rooms or desks in Settings → Counters.</Empty> : (
            <ul className="divide-y divide-zinc-200">
              {s.counters.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="font-medium">{c.name}</p>
                    <p className="text-xs text-zinc-500">{c.is_open ? `Open · ${c.user_name ?? '—'}` : 'Closed'} · {c.serviceIds.map((id) => s.services.find((x) => x.id === id)?.prefix).join(', ')}</p>
                  </div>
                  {c.current ? (
                    <div className="flex items-center gap-2"><span className={cx('font-mono text-lg font-bold tabular', c.current.status === 'called' && 'led')}>{c.current.code}</span>
                      <StatusBadge status={c.current.status} /></div>
                  ) : <span className="flex items-center gap-1 text-sm text-zinc-400"><Clock className="size-3.5" />idle</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
