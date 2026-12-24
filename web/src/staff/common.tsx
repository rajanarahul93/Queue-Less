import { useState } from 'react';
import { ArrowRightLeft, Ban, Bell, CheckCircle2, Flag, Play, RotateCcw, SkipForward, UserX, Pencil } from 'lucide-react';
import { api, fmtMin, fmtTime, post, useAction, useApi } from '../lib';
import { Badge, Button, Field, Input, Modal, Select, StatusBadge, Textarea } from '../ui';
import { can, type Me } from './Shell';

export type Tok = {
  id: number; code: string; status: string; source: string; service_id: number; counter_id: number | null; priority: number; priority_reason: string | null;
  customer_name: string | null; customer_phone: string | null; notes: string | null; call_count: number; created_at: number; called_at: number | null;
  serving_at: number | null; completed_at: number | null; estimateMin: number | null; public_id: string; appointment_id: number | null;
};
export type Snapshot = {
  date: string; now: number; isOpen: boolean; onBreak: boolean; today: any;
  settings: { priorityCategories: { key: string; label: string; weight: number }[] };
  services: { id: number; name: string; prefix: string; active: number; waiting: number; avgMin: number; historySamples: number; openCounters: number; nextEstimateMin: number | null; walkins: number; appointments: number }[];
  counters: { id: number; name: string; is_open: number; user_id: number | null; user_name: string | null; serviceIds: number[]; current: Tok | null }[];
  tokens: Tok[];
  stats: { total: number; waiting: number; called: number; serving: number; completed: number; skipped: number; cancelled: number; noShow: number; workloadMin: number; avgWaitMin: number | null; avgServiceMin: number | null };
};

export const useSnapshot = () => useApi<Snapshot>('/api/staff/snapshot', { live: true, cacheKey: 'ql_staff_snapshot', intervalMs: 60_000 });

export const SOURCE_LABEL: Record<string, string> = { walkin: 'Walk-in', online: 'Online', appointment: 'Appointment' };

export function act(id: number, action: string, body: Record<string, unknown> = {}) {
  return post(`/api/staff/tokens/${id}/${action}`, body);
}

export function TokenModal({ token, snap, me, onClose, onChanged }: { token: Tok | null; snap: Snapshot; me: Me; onClose: () => void; onChanged: () => void }) {
  const { busy, run } = useAction();
  const [counter, setCounter] = useState<number | ''>('');
  const [prio, setPrio] = useState('');
  const [reason, setReason] = useState('');
  const [edit, setEdit] = useState<{ name: string; phone: string } | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const history = useApi<any[]>(token && can(me, 'audit.view') ? `/api/admin/audit?tokenId=${token.id}` : null);
  if (!token) return <Modal open={false} onClose={onClose} title="">{null}</Modal>;

  const svc = snap.services.find((s) => s.id === token.service_id);
  const eligible = snap.counters.filter((c) => c.serviceIds.includes(token.service_id) && c.id !== token.counter_id);
  const freeCounters = eligible.filter((c) => !c.current);
  const go = (action: string, body: Record<string, unknown> = {}, msg?: string) =>
    run(async () => { await act(token.id, action, body); onChanged(); onClose(); }, msg ?? `${token.code} updated`);
  const serve = can(me, 'queue.serve'), manage = can(me, 'queue.manage');
  const s = token.status;

  return (
    <Modal open onClose={onClose} title={`Token ${token.code}`} wide>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={s} />
        <Badge>{svc?.name}</Badge>
        <Badge>{SOURCE_LABEL[token.source]}</Badge>
        {token.priority > 0 && <Badge className="bg-orange-50 text-orange-800 ring-orange-200"><Flag className="size-3" />{token.priority_reason}</Badge>}
      </div>

      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        <div><dt className="text-zinc-500">Name</dt><dd>{token.customer_name ?? '—'}</dd></div>
        <div><dt className="text-zinc-500">Phone</dt><dd>{token.customer_phone ? <a className="underline" href={`tel:${token.customer_phone}`}>{token.customer_phone}</a> : '—'}</dd></div>
        <div><dt className="text-zinc-500">Joined</dt><dd>{fmtTime(token.created_at)}</dd></div>
        <div><dt className="text-zinc-500">{s === 'waiting' ? 'Est. wait' : 'Called'}</dt><dd>{s === 'waiting' ? fmtMin(token.estimateMin) : fmtTime(token.called_at)}</dd></div>
        {token.counter_id && <div><dt className="text-zinc-500">Counter</dt><dd>{snap.counters.find((c) => c.id === token.counter_id)?.name}</dd></div>}
      </dl>

      <div className="flex flex-wrap gap-2">
        {s === 'called' && serve && <>
          <Button variant="primary" busy={busy} onClick={() => go('start', {}, `Serving ${token.code}`)}><Play className="size-4" />Start service</Button>
          <Button busy={busy} onClick={() => go('recall', {}, `${token.code} called again`)}><Bell className="size-4" />Recall</Button>
        </>}
        {s === 'serving' && serve && <Button variant="success" busy={busy} onClick={() => go('complete', notes != null ? { notes } : {}, `${token.code} completed`)}><CheckCircle2 className="size-4" />Complete</Button>}
        {(s === 'waiting' || s === 'called') && serve && <Button busy={busy} onClick={() => go('skip', {}, `${token.code} skipped`)}><SkipForward className="size-4" />Skip</Button>}
        {s === 'skipped' && manage && <Button variant="primary" busy={busy} onClick={() => go('requeue', {}, `${token.code} back in queue`)}><RotateCcw className="size-4" />Put back in queue</Button>}
        {['waiting', 'called', 'skipped'].includes(s) && serve && <Button busy={busy} onClick={() => go('no_show', {}, `${token.code} marked no-show`)}><UserX className="size-4" />No-show</Button>}
        {['waiting', 'called', 'skipped'].includes(s) && manage && <Button variant="danger" busy={busy} onClick={() => confirm(`Cancel ${token.code}?`) && go('cancel', {}, `${token.code} cancelled`)}><Ban className="size-4" />Cancel</Button>}
        {manage && <Button variant="ghost" onClick={() => setEdit({ name: token.customer_name ?? '', phone: token.customer_phone ?? '' })}><Pencil className="size-4" />Edit details</Button>}
      </div>

      {s === 'waiting' && serve && freeCounters.length > 0 && (
        <div className="mt-4 flex items-end gap-2 rounded-lg bg-zinc-50 p-3">
          <Field label="Call now to" className="flex-1">
            <Select value={counter} onChange={(e) => setCounter(Number(e.target.value) || '')}>
              <option value="">Choose counter…</option>{freeCounters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <Button variant="primary" disabled={!counter} busy={busy} onClick={() => go('call', { counterId: counter }, `${token.code} called`)}><Bell className="size-4" />Call</Button>
        </div>
      )}

      {['waiting', 'called', 'serving'].includes(s) && manage && eligible.length > 0 && (
        <div className="mt-3 flex items-end gap-2 rounded-lg bg-zinc-50 p-3">
          <Field label={s === 'waiting' ? 'Assign to counter (only that counter will call it)' : 'Transfer to counter'} className="flex-1">
            <Select value={counter} onChange={(e) => setCounter(Number(e.target.value) || '')}>
              <option value="">Choose counter…</option>{eligible.map((c) => <option key={c.id} value={c.id} disabled={s !== 'waiting' && !!c.current}>{c.name}{c.current ? ` (busy: ${c.current.code})` : ''}</option>)}
            </Select>
          </Field>
          <Button disabled={!counter} busy={busy} onClick={() => go('transfer', { counterId: counter }, `${token.code} transferred`)}><ArrowRightLeft className="size-4" />{s === 'waiting' ? 'Assign' : 'Transfer'}</Button>
        </div>
      )}

      {s === 'waiting' && can(me, 'queue.prioritize') && (
        <div className="mt-3 rounded-lg bg-zinc-50 p-3">
          <p className="mb-2 text-sm font-medium">Priority</p>
          <div className="flex flex-wrap items-end gap-2">
            <Select value={prio} onChange={(e) => setPrio(e.target.value)} className="w-48">
              <option value="">{token.priority ? 'Remove priority' : 'Choose category…'}</option>
              {snap.settings.priorityCategories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
            </Select>
            {prio && <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, kept in audit log)" className="flex-1 min-w-48" maxLength={200} />}
            <Button disabled={(!!prio && !reason.trim()) || (!prio && !token.priority)} busy={busy}
              onClick={() => go('prioritize', { priorityKey: prio || null, reason }, prio ? `${token.code} prioritised` : 'Priority removed')}><Flag className="size-4" />Apply</Button>
          </div>
          <p className="mt-1.5 text-xs text-zinc-500">Priority moves this token ahead of others in the same service. Every change is logged with your name.</p>
        </div>
      )}

      {(s === 'serving' || s === 'completed') && serve && (
        <div className="mt-3">
          <Field label="Operational note (optional)" hint="E.g. “report ready Friday”. Do not record diagnoses or medical details.">
            <Textarea rows={2} maxLength={500} value={notes ?? token.notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {s === 'completed' && <Button size="sm" className="mt-2" disabled={notes == null} busy={busy} onClick={() => go('note', { notes }, 'Note saved')}>Save note</Button>}
        </div>
      )}

      {edit && (
        <div className="mt-3 grid gap-2 rounded-lg bg-zinc-50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} maxLength={80} /></Field>
          <Field label="Phone"><Input value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} inputMode="tel" maxLength={20} /></Field>
          <Button busy={busy} onClick={() => run(async () => { await api(`/api/staff/tokens/${token.id}`, { method: 'PATCH', body: { name: edit.name || null, phone: edit.phone || null } }); onChanged(); setEdit(null); }, 'Details saved')}>Save</Button>
        </div>
      )}

      {history.data && history.data.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium text-zinc-600">History</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {history.data.map((e) => <li key={e.id} className="flex justify-between gap-4"><span>{e.action.replace('token.', '').replace('_', ' ')}{e.detail && JSON.parse(e.detail).reason ? ` — ${JSON.parse(e.detail).reason}` : ''}</span><span className="text-zinc-500">{e.actor_name ?? e.actor_type} · {fmtTime(e.created_at)}</span></li>)}
          </ul>
        </details>
      )}
    </Modal>
  );
}
