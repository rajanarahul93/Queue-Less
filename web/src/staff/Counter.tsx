import { useState } from 'react';
import { Bell, CheckCircle2, Flag, Megaphone, Play, Power, SkipForward, UserX } from 'lucide-react';
import { fmtMin, fmtTime, post, useAction, useLocal, useNow } from '../lib';
import { Badge, Button, Card, Empty, ErrorState, Field, PageHeader, Select, Spinner, StatusBadge, Textarea, cx } from '../ui';
import { act, SOURCE_LABEL, TokenModal, useSnapshot } from './common';
import { useMe } from './Shell';
import { BoardArt, SlipArt } from '../art';

export default function Counter() {
  const { me } = useMe();
  const { data: s, error, reload } = useSnapshot();
  const [counterId, setCounterId] = useLocal<number>('ql_my_counter', 0);
  const [notes, setNotes] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const { busy, run } = useAction();
  const now = useNow(15_000);

  if (!s) return error ? <ErrorState error={error} onRetry={reload} /> : <Spinner />;
  const c = s.counters.find((x) => x.id === counterId);
  if (!c) {
    return (
      <>
        <PageHeader title="My counter" sub="Pick the room or desk you are working at on this computer." />
        {s.counters.length === 0 ? <Empty icon={<BoardArt />} title="No counters configured">An admin can add them in Settings → Counters.</Empty> : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {s.counters.map((x) => (
              <button key={x.id} onClick={() => setCounterId(x.id)} className="rounded-xl bg-white p-5 text-left ring-1 ring-zinc-200 hover:ring-zinc-400">
                <p className="text-lg font-semibold">{x.name}</p>
                <p className="text-sm text-zinc-500">{x.serviceIds.map((id) => s.services.find((v) => v.id === id)?.name).join(', ') || 'No services assigned'}</p>
                <p className="mt-2 text-xs text-zinc-500">{x.is_open ? `Open · ${x.user_name}` : 'Closed'}</p>
              </button>
            ))}
          </div>
        )}
      </>
    );
  }

  const cur = c.current;
  const queue = s.tokens.filter((t) => t.status === 'waiting' && c.serviceIds.includes(t.service_id) && (t.counter_id == null || t.counter_id === c.id));
  const elapsed = cur ? Math.max(0, (now - (cur.serving_at ?? cur.called_at ?? now)) / 60_000) : 0;
  const doAct = (action: string, body: Record<string, unknown> = {}, msg?: string) =>
    run(async () => { await act(cur!.id, action, body); setNotes(''); reload(); }, msg);
  const callNext = () => run(async () => {
    const r = await post(`/api/staff/counters/${c.id}/next`);
    reload();
    return r;
  }).then((r) => { if (r && !r.token) alert('No one is waiting for this counter.'); });

  return (
    <>
      <PageHeader title={c.name} sub={c.serviceIds.map((id) => s.services.find((v) => v.id === id)?.name).join(' · ')}
        actions={<>
          <Select value={c.id} onChange={(e) => setCounterId(Number(e.target.value))} className="w-40" aria-label="Switch counter">
            {s.counters.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select>
          <Button variant={c.is_open ? 'secondary' : 'primary'} busy={busy}
            onClick={() => run(() => post(`/api/staff/counters/${c.id}/open`, { open: !c.is_open }).then(reload), c.is_open ? 'Counter closed' : 'Counter open')}>
            <Power className="size-4" />{c.is_open ? 'Close counter' : 'Open counter'}
          </Button>
        </>} />

      {!c.is_open && <div className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200">This counter is closed. Open it so patients get accurate waiting times and you can call the next person.</div>}

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card>
          {cur ? (
            <div>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-sm font-medium text-zinc-500">{cur.status === 'called' ? 'Called, waiting for the patient' : 'Now serving'}</p>
                  <p className={cx('text-7xl font-bold', cur.status === 'called' && 'led')}>{cur.code}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <StatusBadge status={cur.status} />
                    <Badge>{SOURCE_LABEL[cur.source]}</Badge>
                    {cur.priority > 0 && <Badge className="bg-orange-50 text-orange-800 ring-orange-200"><Flag className="size-3" />{cur.priority_reason}</Badge>}
                    {cur.call_count > 1 && <Badge>called {cur.call_count}×</Badge>}
                  </div>
                </div>
                <div className="text-right text-sm text-zinc-600">
                  {cur.customer_name && <p className="text-lg font-medium text-zinc-900">{cur.customer_name}</p>}
                  <p>Joined {fmtTime(cur.created_at)}</p>
                  <p className="tabular">{cur.status === 'serving' ? `In service ${fmtMin(elapsed)}` : `Called ${fmtMin(elapsed)} ago`}</p>
                </div>
              </div>

              {cur.status === 'serving' && (
                <Field label="Note (optional)" hint="Operational only, e.g. “sample collected, report Friday”. No diagnoses." className="mt-5">
                  <Textarea rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
                </Field>
              )}

              <div className="mt-5 flex flex-wrap gap-2">
                {cur.status === 'called' && <>
                  <Button variant="primary" size="xl" busy={busy} onClick={() => doAct('start')}><Play className="size-5" />Patient arrived</Button>
                  <Button size="xl" busy={busy} onClick={() => doAct('recall', {}, `${cur.code} called again`)}><Megaphone className="size-5" />Recall</Button>
                  <Button size="xl" busy={busy} onClick={() => doAct('skip', {}, `${cur.code} skipped`)}><SkipForward className="size-5" />Skip</Button>
                  <Button size="xl" variant="danger" busy={busy} onClick={() => doAct('no_show', {}, `${cur.code} marked no-show`)}><UserX className="size-5" />No-show</Button>
                </>}
                {cur.status === 'serving' && <>
                  <Button variant="success" size="xl" busy={busy} onClick={() => doAct('complete', notes ? { notes } : {}, `${cur.code} completed`)}><CheckCircle2 className="size-5" />Complete</Button>
                  <Button size="xl" busy={busy} onClick={() => run(async () => { await act(cur.id, 'complete', notes ? { notes } : {}); setNotes(''); await callNext(); })}><CheckCircle2 className="size-5" />Complete &amp; call next</Button>
                </>}
                <Button size="xl" variant="ghost" onClick={() => setOpen(cur.id)}>More…</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center py-10 text-center">
              <p className="text-zinc-500">{queue.length ? `${queue.length} waiting for this counter` : 'No one waiting right now'}</p>
              <Button variant="primary" size="xl" className="mt-4 min-w-64" disabled={!c.is_open || !queue.length} busy={busy} onClick={callNext}>
                <Bell className="size-6" />Call next{queue[0] ? ` · ${queue[0].code}` : ''}
              </Button>
              {!c.is_open && <p className="mt-2 text-sm text-zinc-500">Open the counter first.</p>}
            </div>
          )}
        </Card>

        <Card title={`Up next · ${queue.length}`} pad={false}>
          {queue.length === 0 ? <Empty icon={<SlipArt />} title="Queue is empty" /> : (
            <ol className="divide-y divide-zinc-200">
              {queue.slice(0, 30).map((t, i) => (
                <li key={t.id}>
                  <button onClick={() => setOpen(t.id)} className={cx('flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-zinc-100', i === 0 && 'bg-zinc-100')}>
                    <span className="w-5 text-xs text-zinc-400 tabular">{i + 1}</span>
                    <span className="font-mono font-semibold">{t.code}</span>
                    {t.priority > 0 && <Flag className="size-3.5 text-orange-500" aria-label="priority" />}
                    <span className="min-w-0 flex-1 truncate text-sm text-zinc-600">{t.customer_name ?? SOURCE_LABEL[t.source]}</span>
                    <span className="text-xs text-zinc-500 tabular">{fmtMin(t.estimateMin)}</span>
                  </button>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
      <TokenModal token={s.tokens.find((t) => t.id === open) ?? null} snap={s} me={me} onClose={() => setOpen(null)} onChanged={reload} />
    </>
  );
}
