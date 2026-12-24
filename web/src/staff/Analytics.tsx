import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Download, Printer } from 'lucide-react';
import { addDays, download, fmtDate, fmtMin, fmtNum, todayIn, useApi } from '../lib';
import { Button, Card, Empty, ErrorState, Input, PageHeader, Spinner, Stat, Table, Tabs } from '../ui';
import { useMe } from './Shell';
import { ChartArt } from '../art';

type A = {
  range: { from: string; to: string };
  summary: Record<string, number | null>;
  appointments: Record<string, number | null>;
  daily: { date: string; total: number; served: number; noShow: number; cancelled: number; avgWaitMin: number | null }[];
  byHour: { hour: number; arrivals: number; avgWaitMin: number | null }[];
  byService: { id: number; name: string; total: number; served: number; noShow: number; avgWaitMin: number | null; avgServiceMin: number | null }[];
  byCounter: { id: number; name: string; served: number; busyMin: number; utilisationPct: number | null }[];
  byStaff: { id: number; name: string; role: string; served: number; avgServiceMin: number | null }[];
};
type Preset = 'today' | '7d' | '30d' | 'month' | 'custom';
const pct = (n: number | null | undefined) => (n == null ? '—' : `${n.toFixed(1)}%`);
const C = { served: '#34d399', sky: '#38bdf8', amber: '#f59e0b', red: '#ef4444', zinc: '#a1a1aa' };

export default function Analytics() {
  const { me } = useMe();
  const today = todayIn(me.business.timezone);
  const [preset, setPreset] = useState<Preset>('7d');
  const [custom, setCustom] = useState({ from: addDays(today, -13), to: today });
  const range = preset === 'today' ? { from: today, to: today } : preset === '7d' ? { from: addDays(today, -6), to: today }
    : preset === '30d' ? { from: addDays(today, -29), to: today } : preset === 'month' ? { from: today.slice(0, 8) + '01', to: today } : custom;
  const qs = `from=${range.from}&to=${range.to}`;
  const { data: a, error, reload } = useApi<A>(`/api/admin/analytics?${qs}`);

  return (
    <>
      <PageHeader title="Analytics" sub={`${fmtDate(range.from)} – ${fmtDate(range.to)} · computed from your queue records`}
        actions={<>
          <Tabs value={preset} onChange={setPreset} items={[{ value: 'today', label: 'Today' }, { value: '7d', label: '7 days' }, { value: '30d', label: '30 days' }, { value: 'month', label: 'This month' }, { value: 'custom', label: 'Custom' }]} />
          {preset === 'custom' && <>
            <Input type="date" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="w-40" aria-label="From" />
            <Input type="date" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="w-40" aria-label="To" />
          </>}
          <Button size="sm" onClick={() => download(`/api/admin/export/daily.csv?${qs}`)}><Download className="size-4" />Daily CSV</Button>
          <Button size="sm" onClick={() => download(`/api/admin/export/tokens.csv?${qs}`)}><Download className="size-4" />Tokens CSV</Button>
          <Button size="sm" onClick={() => window.print()}><Printer className="size-4" />Print / PDF</Button>
        </>} />
      <div className="hidden print:block mb-4"><p className="text-lg font-semibold">{me.business.name} — report {range.from} to {range.to}</p></div>

      {!a ? (error ? <ErrorState error={error} onRetry={reload} /> : <Spinner />) : a.summary.total === 0 ? (
        <Card><Empty icon={<ChartArt />} title="No queue activity in this period">Numbers appear here as soon as tokens are issued and served. Nothing is estimated or sample data.</Empty></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-zinc-200 ring-1 ring-zinc-200 md:grid-cols-4 xl:grid-cols-6">
            <Stat label="Customers" value={fmtNum(a.summary.total)} sub={`${a.summary.walkins} walk-in · ${a.summary.online} online · ${a.summary.fromAppointments} appt.`} />
            <Stat label="Served" value={fmtNum(a.summary.served)} tone="emerald" sub={`${fmtNum((a.summary.served ?? 0) / Math.max(1, a.daily.length), 1)} per day`} />
            <Stat label="Avg wait" value={fmtMin(a.summary.avgWaitMin)} tone="amber" sub="join → called" />
            <Stat label="Avg service" value={fmtMin(a.summary.avgServiceMin)} tone="violet" sub="start → complete" />
            <Stat label="No-show rate" value={pct(a.summary.noShowPct)} tone="red" sub={`${a.summary.noShow} no-shows`} />
            <Stat label="Abandonment" value={pct(a.summary.abandonmentPct)} sub="no-show + left queue" />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Customers per day" className="print-break">
              <div className="h-64"><ResponsiveContainer>
                <BarChart data={a.daily.map((d) => ({ ...d, label: fmtDate(d.date) }))}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#3f3f46" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={30} />
                  <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="served" name="Served" stackId="a" fill={C.served} />
                  <Bar dataKey="noShow" name="No-show" stackId="a" fill={C.red} />
                  <Bar dataKey="cancelled" name="Cancelled" stackId="a" fill={C.zinc} />
                </BarChart>
              </ResponsiveContainer></div>
            </Card>
            <Card title="Peak hours: arrivals and average wait" className="print-break">
              <div className="h-64"><ResponsiveContainer>
                <ComposedChart data={a.byHour.filter((h) => h.arrivals > 0 || (h.hour >= 8 && h.hour <= 20)).map((h) => ({ ...h, label: `${String(h.hour).padStart(2, '0')}:00`, wait: h.avgWaitMin && Math.round(h.avgWaitMin) }))}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#3f3f46" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} /><YAxis yAxisId="l" allowDecimals={false} tick={{ fontSize: 11 }} width={30} /><YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11 }} width={30} unit="m" />
                  <Tooltip /><Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar yAxisId="l" dataKey="arrivals" name="Arrivals" fill={C.sky} />
                  <Line yAxisId="r" dataKey="wait" name="Avg wait (min)" stroke={C.amber} strokeWidth={2} dot={false} connectNulls />
                </ComposedChart>
              </ResponsiveContainer></div>
            </Card>
          </div>

          <Card title="By service" pad={false} className="print-break">
            <Table head={['Service', 'Customers', 'Served', 'No-shows', 'Avg wait', 'Avg service']}>
              {a.byService.map((s) => <tr key={s.id}><td className="px-3 py-2 font-medium">{s.name}</td><td className="px-3 py-2 tabular">{s.total}</td><td className="px-3 py-2 tabular">{s.served}</td><td className="px-3 py-2 tabular">{s.noShow}</td><td className="px-3 py-2 tabular">{fmtMin(s.avgWaitMin)}</td><td className="px-3 py-2 tabular">{fmtMin(s.avgServiceMin)}</td></tr>)}
            </Table>
          </Card>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card title="Counter utilisation" pad={false} className="print-break">
              <Table head={['Counter', 'Served', 'Busy', 'Utilisation']} empty={!a.byCounter.length && <Empty title="No completed services" />}>
                {a.byCounter.map((c) => <tr key={c.id}><td className="px-3 py-2 font-medium">{c.name}</td><td className="px-3 py-2 tabular">{c.served}</td><td className="px-3 py-2 tabular">{fmtMin(c.busyMin)}</td><td className="px-3 py-2 tabular">{pct(c.utilisationPct)}</td></tr>)}
              </Table>
              <p className="px-3 py-2 text-xs text-zinc-500">Utilisation = time serving ÷ time from first call to last completion each day.</p>
            </Card>
            <Card title="Staff workload" pad={false} className="print-break">
              <Table head={['Staff', 'Served', 'Avg service']} empty={!a.byStaff.length && <Empty title="No completed services" />}>
                {a.byStaff.map((u) => <tr key={u.id}><td className="px-3 py-2 font-medium">{u.name}<span className="ml-1 text-xs text-zinc-400">{u.role}</span></td><td className="px-3 py-2 tabular">{u.served}</td><td className="px-3 py-2 tabular">{fmtMin(u.avgServiceMin)}</td></tr>)}
              </Table>
            </Card>
            <Card title="Appointments" className="print-break">
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {[['Booked total', a.appointments.total], ['Completed', a.appointments.completed], ['Still booked', a.appointments.booked], ['Checked in', a.appointments.checkedIn], ['No-show', a.appointments.noShow], ['Cancelled', a.appointments.cancelled]].map(([l, v]) => (
                  <div key={l as string}><dt className="text-zinc-500">{l}</dt><dd className="text-lg font-semibold tabular">{fmtNum(v as number)}</dd></div>
                ))}
                <div className="col-span-2 border-t border-zinc-200 pt-2"><dt className="text-zinc-500">Completion rate</dt><dd className="text-lg font-semibold">{pct(a.appointments.completionPct)}</dd></div>
              </dl>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
