import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Download, Plus, Printer, Trash2, DatabaseBackup, ShieldCheck } from 'lucide-react';
import { api, download, fmtDate, post, useAction, useApi, WEEKDAYS } from '../lib';
import { Badge, Button, Card, Empty, ErrorState, Field, Input, Modal, PageHeader, Select, Spinner, Table, Tabs, Textarea, Toggle } from '../ui';
import { useMe } from './Shell';
import { QR, downloadQr, useBaseUrl } from './qr';
import { BoardArt } from '../art';

type Settings = Record<string, any> & { priorityCategories: { key: string; label: string; weight: number }[] };
type Svc = { id: number; name: string; description: string; prefix: string; avg_minutes: number; walkins: number; online_join: number; appointments: number; slot_minutes: number; slot_capacity: number; max_queue: number; active: number; sort: number };
type Config = {
  business: { id: number; slug: string; name: string; category: string; address: string; phone: string; email: string; about: string; logo: string | null; timezone: string; settings: Settings };
  hours: { weekday: number; open_time: string | null; close_time: string | null; break_start: string | null; break_end: string | null }[];
  holidays: { id: number; date: string; name: string }[];
  services: Svc[];
  counters: { id: number; name: string; serviceIds: number[]; is_open: number }[];
  users: { id: number; name: string; email: string; role: string; is_owner: number; active: number }[];
};
type Tab = 'business' | 'hours' | 'services' | 'counters' | 'staff' | 'policies' | 'qr' | 'privacy' | 'backups';

export default function SettingsPage() {
  const [sp] = useSearchParams();
  const [tab, setTab] = useState<Tab>((sp.get('tab') as Tab) || 'business');
  const { data: cfg, error, reload } = useApi<Config>('/api/admin/config');
  const { reloadMe } = useMe();
  if (!cfg) return error ? <ErrorState error={error} onRetry={reload} /> : <Spinner />;
  const done = () => { reload(); reloadMe(); };
  return (
    <>
      <PageHeader title="Settings" sub={sp.get('welcome') ? 'Welcome! Set your services, rooms and staff, then print your QR code.' : `${cfg.business.name} · /b/${cfg.business.slug}`} />
      <div className="mb-5 overflow-x-auto"><Tabs value={tab} onChange={setTab} items={[
        { value: 'business', label: 'Business' }, { value: 'hours', label: 'Hours' }, { value: 'services', label: 'Services' },
        { value: 'counters', label: 'Counters' }, { value: 'staff', label: 'Staff' }, { value: 'policies', label: 'Queue rules' },
        { value: 'qr', label: 'QR codes' }, { value: 'privacy', label: 'Privacy' }, { value: 'backups', label: 'Backups' },
      ]} /></div>
      {tab === 'business' && <BusinessTab cfg={cfg} onSaved={done} />}
      {tab === 'hours' && <HoursTab cfg={cfg} onSaved={done} />}
      {tab === 'services' && <ServicesTab cfg={cfg} onSaved={done} />}
      {tab === 'counters' && <CountersTab cfg={cfg} onSaved={done} />}
      {tab === 'staff' && <StaffTab cfg={cfg} onSaved={done} />}
      {tab === 'policies' && <PoliciesTab cfg={cfg} onSaved={done} />}
      {tab === 'qr' && <QrTab cfg={cfg} />}
      {tab === 'privacy' && <PrivacyTab cfg={cfg} onSaved={done} />}
      {tab === 'backups' && <BackupsTab />}
    </>
  );
}

const saveBusiness = (cfg: Config, patch: Partial<Config['business']>) => {
  const b = { ...cfg.business, ...patch };
  return api('/api/admin/business', { method: 'PUT', body: { name: b.name, category: b.category, address: b.address, phone: b.phone, email: b.email, about: b.about, timezone: b.timezone, logo: b.logo, settings: b.settings } });
};

function BusinessTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [b, setB] = useState(cfg.business);
  const { busy, run } = useAction();
  const set = (k: keyof Config['business']) => (e: { target: { value: string } }) => setB({ ...b, [k]: e.target.value });
  const onLogo = async (f?: File) => {
    if (!f) return;
    // Shrink to 256px WebP: the logo travels in every search result and TV update. Browsers that can't encode WebP give PNG.
    const img = await createImageBitmap(f).catch(() => null);
    if (!img) return alert('Please choose a PNG, JPEG or WebP image.');
    const k = Math.min(1, 256 / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    setB({ ...b, logo: c.toDataURL('image/webp', 0.85) });
  };
  return (
    <Card>
      <form className="grid max-w-3xl gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => saveBusiness(cfg, b).then(onSaved), 'Saved'); }}>
        <Field label="Business name"><Input value={b.name} onChange={set('name')} required /></Field>
        <Field label="Time zone"><Input value={b.timezone} onChange={set('timezone')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input value={b.address} onChange={set('address')} /></Field>
        <Field label="Public phone"><Input value={b.phone} onChange={set('phone')} /></Field>
        <Field label="Public email"><Input value={b.email} onChange={set('email')} type="email" /></Field>
        <Field label="About (shown on your patient page)" className="sm:col-span-2"><Textarea rows={3} value={b.about} onChange={set('about')} maxLength={1000} placeholder="e.g. Please bring previous reports. Fasting samples 8–10 am." /></Field>
        <Field label="Logo (PNG, JPEG or WebP, under 200 KB)" className="sm:col-span-2">
          <div className="flex items-center gap-3">
            {b.logo && <img src={b.logo} alt="Logo" className="size-14 rounded-lg object-cover ring-1 ring-zinc-200" />}
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => onLogo(e.target.files?.[0])} className="text-sm text-zinc-500 file:mr-3 file:h-9 file:cursor-pointer file:rounded-lg file:border-0 file:bg-zinc-100 file:px-3 file:text-sm file:font-medium file:text-zinc-800 file:ring-1 file:ring-zinc-300 hover:file:bg-zinc-200" />
            {b.logo && <Button size="sm" variant="ghost" onClick={() => setB({ ...b, logo: null })}>Remove</Button>}
          </div>
        </Field>
        <div className="sm:col-span-2"><Button type="submit" variant="primary" busy={busy}>Save</Button></div>
      </form>
    </Card>
  );
}

function HoursTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [rows, setRows] = useState(() => Array.from({ length: 7 }, (_, d) => cfg.hours.find((h) => h.weekday === d) ?? { weekday: d, open_time: null, close_time: null, break_start: null, break_end: null }));
  const [hol, setHol] = useState({ date: '', name: '' });
  const { busy, run } = useAction();
  const upd = (d: number, patch: Partial<typeof rows[0]>) => setRows(rows.map((r) => (r.weekday === d ? { ...r, ...patch } : r)));
  return (
    <div className="grid gap-6 2xl:grid-cols-[1fr_22rem]">
      <Card title="Weekly hours">
        <div className="space-y-2">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const r = rows[d];
            const open = !!r.open_time;
            return (
              <div key={d} className="flex flex-wrap items-center gap-2">
                <span className="w-28 text-sm font-medium">{WEEKDAYS[d]}</span>
                <Toggle checked={open} onChange={(v) => upd(d, v ? { open_time: '09:00', close_time: '18:00' } : { open_time: null, close_time: null, break_start: null, break_end: null })} label={open ? 'Open' : 'Closed'} />
                {open && <>
                  <Input type="time" value={r.open_time!} onChange={(e) => upd(d, { open_time: e.target.value })} className="w-36" aria-label={`${WEEKDAYS[d]} opens`} />
                  <span className="text-zinc-400">to</span>
                  <Input type="time" value={r.close_time!} onChange={(e) => upd(d, { close_time: e.target.value })} className="w-36" aria-label={`${WEEKDAYS[d]} closes`} />
                  <span className="ml-4 text-sm text-zinc-500">Break</span>
                  <Input type="time" value={r.break_start ?? ''} onChange={(e) => upd(d, { break_start: e.target.value || null })} className="w-36" aria-label={`${WEEKDAYS[d]} break starts`} />
                  <span className="text-zinc-400">to</span>
                  <Input type="time" value={r.break_end ?? ''} onChange={(e) => upd(d, { break_end: e.target.value || null })} className="w-36" aria-label={`${WEEKDAYS[d]} break ends`} />
                </>}
              </div>
            );
          })}
        </div>
        <Button className="mt-4" variant="primary" busy={busy} onClick={() => run(() => api('/api/admin/hours', { method: 'PUT', body: rows }).then(onSaved), 'Hours saved')}>Save hours</Button>
      </Card>
      <Card title="Holidays & closures">
        <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); run(() => post('/api/admin/holidays', hol).then(() => { setHol({ date: '', name: '' }); onSaved(); }), 'Added'); }}>
          <Input type="date" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} required className="w-40" />
          <Input value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} placeholder="Name" />
          <Button type="submit" aria-label="Add holiday"><Plus className="size-4" /></Button>
        </form>
        {cfg.holidays.length === 0 ? <p className="text-sm text-zinc-500">No closures added.</p> : (
          <ul className="divide-y divide-zinc-200 text-sm">{cfg.holidays.map((h) => (
            <li key={h.id} className="flex items-center justify-between py-2"><span>{fmtDate(h.date)} {h.name && <span className="text-zinc-500">· {h.name}</span>}</span>
              <Button size="sm" variant="ghost" onClick={() => run(() => api(`/api/admin/holidays/${h.id}`, { method: 'DELETE' }).then(onSaved))} aria-label="Remove"><Trash2 className="size-4" /></Button></li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}

const blankSvc: Omit<Svc, 'id'> = { name: '', description: '', prefix: '', avg_minutes: 10, walkins: 1, online_join: 1, appointments: 0, slot_minutes: 15, slot_capacity: 1, max_queue: 0, active: 1, sort: 0 };
function ServicesTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [edit, setEdit] = useState<(Omit<Svc, 'id'> & { id?: number }) | null>(null);
  const { busy, run } = useAction();
  const save = () => run(async () => {
    const body = { ...edit, walkins: !!edit!.walkins, online_join: !!edit!.online_join, appointments: !!edit!.appointments, active: !!edit!.active };
    if (edit!.id) await api(`/api/admin/services/${edit!.id}`, { method: 'PUT', body }); else await post('/api/admin/services', body);
    setEdit(null); onSaved();
  }, 'Service saved');
  const n = (k: keyof Svc) => (e: { target: { value: string } }) => setEdit({ ...edit!, [k]: Number(e.target.value) });
  return (
    <Card pad={false} title="Services" actions={<Button size="sm" variant="primary" onClick={() => setEdit({ ...blankSvc, prefix: String.fromCharCode(65 + cfg.services.length % 26) })}><Plus className="size-4" />Add service</Button>}>
      <Table head={['Service', 'Prefix', 'Avg time', 'Walk-in', 'Online', 'Appointments', 'Queue limit', '']}>
        {cfg.services.map((s) => (
          <tr key={s.id} className={s.active ? '' : 'opacity-50'}>
            <td className="px-3 py-2.5 font-medium">{s.name}{!s.active && <Badge className="ml-2">inactive</Badge>}</td>
            <td className="px-3 py-2.5 font-mono">{s.prefix}</td><td className="px-3 py-2.5">{s.avg_minutes} min</td>
            <td className="px-3 py-2.5">{s.walkins ? 'Yes' : '—'}</td><td className="px-3 py-2.5">{s.online_join ? 'Yes' : '—'}</td>
            <td className="px-3 py-2.5">{s.appointments ? `${s.slot_minutes} min × ${s.slot_capacity}` : '—'}</td>
            <td className="px-3 py-2.5">{s.max_queue || '∞'}</td>
            <td className="px-3 py-2.5 text-right"><Button size="sm" onClick={() => setEdit(s)}>Edit</Button></td>
          </tr>
        ))}
      </Table>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit service' : 'New service'} wide footer={<>
        {edit?.id && <Button variant="danger" className="mr-auto" onClick={() => confirm('Delete this service?') && run(() => api(`/api/admin/services/${edit.id}`, { method: 'DELETE' }).then(() => { setEdit(null); onSaved(); }), 'Deleted')}>Delete</Button>}
        <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" busy={busy} onClick={save}>Save</Button>
      </>}>
        {edit && <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Blood test" /></Field>
          <Field label="Token prefix" hint="1–3 letters, e.g. L → L-001"><Input value={edit.prefix} onChange={(e) => setEdit({ ...edit, prefix: e.target.value.toUpperCase() })} maxLength={3} /></Field>
          <Field label="Description (optional)" className="sm:col-span-2"><Input value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <Field label="Typical duration (minutes)" hint="Starting point for estimates; replaced by real averages over time."><Input type="number" min={1} max={480} value={edit.avg_minutes} onChange={n('avg_minutes')} /></Field>
          <Field label="Queue limit (0 = none)"><Input type="number" min={0} max={1000} value={edit.max_queue} onChange={n('max_queue')} /></Field>
          <div className="sm:col-span-2 grid gap-1 sm:grid-cols-2">
            <Toggle checked={!!edit.active} onChange={(v) => setEdit({ ...edit, active: +v })} label="Active" />
            <Toggle checked={!!edit.walkins} onChange={(v) => setEdit({ ...edit, walkins: +v })} label="Walk-ins at reception" />
            <Toggle checked={!!edit.online_join} onChange={(v) => setEdit({ ...edit, online_join: +v })} label="Patients can join by QR / link" />
            <Toggle checked={!!edit.appointments} onChange={(v) => setEdit({ ...edit, appointments: +v })} label="Takes appointments" />
          </div>
          {!!edit.appointments && <>
            <Field label="Slot length (minutes)"><Input type="number" min={5} max={240} value={edit.slot_minutes} onChange={n('slot_minutes')} /></Field>
            <Field label="People per slot" hint="Raise for labs with several collection chairs."><Input type="number" min={1} max={50} value={edit.slot_capacity} onChange={n('slot_capacity')} /></Field>
          </>}
          <Field label="Sort order"><Input type="number" min={0} value={edit.sort} onChange={n('sort')} /></Field>
        </div>}
      </Modal>
    </Card>
  );
}

function CountersTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [edit, setEdit] = useState<{ id?: number; name: string; serviceIds: number[] } | null>(null);
  const { busy, run } = useAction();
  return (
    <Card pad={false} title="Counters, rooms and desks" actions={<Button size="sm" variant="primary" onClick={() => setEdit({ name: `Room ${cfg.counters.length + 1}`, serviceIds: cfg.services.filter((s) => s.active).map((s) => s.id) })}><Plus className="size-4" />Add counter</Button>}>
      {cfg.counters.length === 0 ? <Empty icon={<BoardArt />} title="No counters">Add one per doctor's room, lab chair or desk.</Empty> : (
        <Table head={['Name', 'Handles', '']}>
          {cfg.counters.map((c) => (
            <tr key={c.id}><td className="px-3 py-2.5 font-medium">{c.name}</td>
              <td className="px-3 py-2.5">{c.serviceIds.map((id) => cfg.services.find((s) => s.id === id)?.name).join(', ') || <span className="text-amber-700">No services, so no one can be called</span>}</td>
              <td className="px-3 py-2.5 text-right"><Button size="sm" onClick={() => setEdit(c)}>Edit</Button></td></tr>
          ))}
        </Table>
      )}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit counter' : 'New counter'} footer={<>
        {edit?.id && <Button variant="danger" className="mr-auto" onClick={() => confirm('Remove this counter? History is kept.') && run(() => api(`/api/admin/counters/${edit.id}`, { method: 'DELETE' }).then(() => { setEdit(null); onSaved(); }), 'Removed')}>Remove</Button>}
        <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => run(async () => {
          if (edit!.id) await api(`/api/admin/counters/${edit!.id}`, { method: 'PUT', body: { name: edit!.name, serviceIds: edit!.serviceIds } });
          else await post('/api/admin/counters', edit);
          setEdit(null); onSaved();
        }, 'Counter saved')}>Save</Button>
      </>}>
        {edit && <div className="space-y-3">
          <Field label="Name (shown on the TV and patient phones)"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Dr. Rao · Room 2" /></Field>
          <div><p className="mb-1 text-sm font-medium">Services handled here</p>
            {cfg.services.map((s) => (
              <label key={s.id} className="flex items-center gap-2 py-1 text-sm">
                <input type="checkbox" checked={edit.serviceIds.includes(s.id)} onChange={(e) => setEdit({ ...edit, serviceIds: e.target.checked ? [...edit.serviceIds, s.id] : edit.serviceIds.filter((x) => x !== s.id) })} />
                {s.name}{!s.active && <span className="text-zinc-400">(inactive)</span>}
              </label>
            ))}
          </div>
        </div>}
      </Modal>
    </Card>
  );
}

function StaffTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const { me } = useMe();
  const [edit, setEdit] = useState<{ id?: number; name: string; email: string; role: string; active: boolean; password: string } | null>(null);
  const { busy, run } = useAction();
  return (
    <Card pad={false} title="Staff accounts" actions={<Button size="sm" variant="primary" onClick={() => setEdit({ name: '', email: '', role: 'receptionist', active: true, password: '' })}><Plus className="size-4" />Add person</Button>}>
      <Table head={['Name', 'Email', 'Role', 'Status', '']}>
        {cfg.users.map((u) => (
          <tr key={u.id}><td className="px-3 py-2.5 font-medium">{u.name}{u.is_owner ? <Badge className="ml-2">owner</Badge> : null}{u.id === me.user.id && <span className="ml-1 text-xs text-zinc-400">(you)</span>}</td>
            <td className="px-3 py-2.5">{u.email}</td><td className="px-3 py-2.5 capitalize">{u.role}</td>
            <td className="px-3 py-2.5">{u.active ? 'Active' : <span className="text-zinc-400">Deactivated</span>}</td>
            <td className="px-3 py-2.5 text-right"><Button size="sm" onClick={() => setEdit({ ...u, active: !!u.active, password: '' })}>Edit</Button></td></tr>
        ))}
      </Table>
      <div className="border-t border-zinc-200 p-4 text-sm text-zinc-600">
        <p><b>Admin</b>: everything, including settings, analytics and audit log. <b>Receptionist</b>: tokens, queue management, appointments. <b>Staff</b> (doctor, technician): their counter only (call, serve, complete, no-show).</p>
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit staff member' : 'Add staff member'} footer={<>
        <Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => run(async () => {
          if (edit!.id) await api(`/api/admin/users/${edit!.id}`, { method: 'PUT', body: { name: edit!.name, role: edit!.role, active: edit!.active, password: edit!.password } });
          else await post('/api/admin/users', edit);
          setEdit(null); onSaved();
        }, 'Saved')}>Save</Button>
      </>}>
        {edit && <div className="space-y-3">
          <Field label="Name"><Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          {!edit.id && <Field label="Email (sign-in)"><Input type="email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>}
          <Field label="Role"><Select value={edit.role} onChange={(e) => setEdit({ ...edit, role: e.target.value })}><option value="admin">Admin</option><option value="receptionist">Receptionist</option><option value="staff">Staff / doctor</option></Select></Field>
          <Field label={edit.id ? 'Reset password (leave blank to keep)' : 'Temporary password'} hint="At least 8 characters. Share it privately; they can change it after signing in.">
            <Input type="text" value={edit.password} onChange={(e) => setEdit({ ...edit, password: e.target.value })} autoComplete="off" />
          </Field>
          {edit.id && <Toggle checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active" hint="Deactivating signs them out everywhere." />}
        </div>}
      </Modal>
    </Card>
  );
}

function PoliciesTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [s, setS] = useState<Settings>(cfg.business.settings);
  const { busy, run } = useAction();
  const num = (k: string) => (e: { target: { value: string } }) => setS({ ...s, [k]: Number(e.target.value) });
  const bool = (k: string) => (v: boolean) => setS({ ...s, [k]: v });
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
      <Card title="Joining the queue">
        <Toggle checked={s.allowOnlineJoin} onChange={bool('allowOnlineJoin')} label="Allow joining by QR code / link" />
        <Toggle checked={s.joinOnlyWhenOpen} onChange={bool('joinOnlyWhenOpen')} label="Only during opening hours" />
        <Toggle checked={s.requireName} onChange={bool('requireName')} label="Require name" />
        <Toggle checked={s.requirePhone} onChange={bool('requirePhone')} label="Require mobile number" hint="Leave off to allow anonymous tokens." />
        <Field label="Maximum people in all queues (0 = no limit)" className="mt-3"><Input type="number" min={0} value={s.maxQueueTotal} onChange={num('maxQueueTotal')} className="w-32" /></Field>
        <Field label="Alert patients when this many are ahead" className="mt-3"><Input type="number" min={0} max={20} value={s.notifyWhenAhead} onChange={num('notifyWhenAhead')} className="w-32" /></Field>
      </Card>
      <Card title="Appointments">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Book up to (days ahead)"><Input type="number" min={0} max={90} value={s.bookingDaysAhead} onChange={num('bookingDaysAhead')} /></Field>
          <Field label="Patients may change until (min before)"><Input type="number" min={0} value={s.cancelCutoffMin} onChange={num('cancelCutoffMin')} /></Field>
          <Field label="Check-in opens (min before)"><Input type="number" min={0} value={s.appointmentEarlyCheckinMin} onChange={num('appointmentEarlyCheckinMin')} /></Field>
          <Field label="Late grace (min)" hint="Later arrivals queue from arrival time."><Input type="number" min={0} value={s.appointmentLateGraceMin} onChange={num('appointmentLateGraceMin')} /></Field>
        </div>
      </Card>
      <Card title="Priority categories">
        <p className="mb-3 text-sm text-zinc-500">Only these can be used to move someone ahead, by reception or admins, with a reason that is logged. Higher weight goes first.</p>
        {s.priorityCategories.map((c, i) => (
          <div key={i} className="mb-2 flex gap-2">
            <Input value={c.label} onChange={(e) => setS({ ...s, priorityCategories: s.priorityCategories.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <Select value={c.weight} onChange={(e) => setS({ ...s, priorityCategories: s.priorityCategories.map((x, j) => (j === i ? { ...x, weight: Number(e.target.value) } : x)) })} className="w-24" aria-label="Weight">
              {[1, 2, 3, 4, 5].map((w) => <option key={w} value={w}>Wt {w}</option>)}
            </Select>
            <Button variant="ghost" onClick={() => setS({ ...s, priorityCategories: s.priorityCategories.filter((_, j) => j !== i) })} aria-label="Remove"><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <Button size="sm" onClick={() => setS({ ...s, priorityCategories: [...s.priorityCategories, { key: `p${Date.now().toString(36)}`, label: 'New category', weight: 1 }] })}><Plus className="size-4" />Add category</Button>
      </Card>
      <Card title="Waiting-room display">
        <Field label="Layout"><Select value={s.displayLayout} onChange={(e) => setS({ ...s, displayLayout: e.target.value })}><option value="split">Now serving + up next</option><option value="grid">Now serving only (many counters)</option></Select></Field>
        <div className="mt-2"><Toggle checked={s.displaySound} onChange={bool('displaySound')} label="Chime and spoken announcement when a token is called" /></div>
        <Field label="Footer message" className="mt-3"><Input value={s.displayMessage} onChange={(e) => setS({ ...s, displayMessage: e.target.value })} maxLength={200} placeholder="e.g. Please keep your phone on silent" /></Field>
      </Card>
      <div className="lg:col-span-2"><Button variant="primary" busy={busy} onClick={() => run(() => saveBusiness(cfg, { settings: s }).then(onSaved), 'Queue rules saved')}>Save queue rules</Button></div>
    </div>
  );
}

function QrTab({ cfg }: { cfg: Config }) {
  const { options } = useBaseUrl();
  const [base, setBase] = useState('');
  // Network addresses arrive after first render; prefer them over localhost until the admin picks one.
  const [picked, setPicked] = useState(false);
  useEffect(() => { if (!picked && options[0] && options[0] !== base) setBase(options[0]); }, [options.join(), picked]);
  const slug = cfg.business.slug;
  const codes = [
    { title: 'Clinic page: join or book', url: `${base}/b/${slug}`, file: `${slug}-qr.png` },
    ...cfg.services.filter((s) => s.active && s.online_join).map((s) => ({ title: `Join queue: ${s.name}`, url: `${base}/b/${slug}?service=${s.id}`, file: `${slug}-${s.prefix}-join.png` })),
    ...cfg.services.filter((s) => s.active && s.appointments).map((s) => ({ title: `Book: ${s.name}`, url: `${base}/b/${slug}/book?service=${s.id}`, file: `${slug}-${s.prefix}-book.png` })),
  ];
  return (
    <>
      <Card className="mb-4 no-print">
        <Field label="Address that phones will open" hint="Pick the address that works on your clinic Wi-Fi. A fixed address (reserve the IP in your router, or set QL_PUBLIC_URL) keeps printed codes valid.">
          <Select value={base} onChange={(e) => { setBase(e.target.value); setPicked(true); }} className="max-w-md">{options.map((o) => <option key={o}>{o}</option>)}</Select>
        </Field>
        <div className="mt-3 flex gap-2"><Button onClick={() => window.print()}><Printer className="size-4" />Print all</Button>
          <a href={`/display/${slug}`} target="_blank" rel="noopener"><Button>Open TV display</Button></a></div>
        {/localhost|127\.0\.0\.1/.test(base) && <p className="mt-2 text-sm text-amber-700">“localhost” only works on this computer. Choose a network address for printed codes.</p>}
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {codes.map((c) => (
          <div key={c.url} className="print-break rounded-xl bg-white p-5 text-center ring-1 ring-zinc-200">
            <p className="font-semibold">{cfg.business.name}</p>
            <p className="mb-3 text-sm text-zinc-600">{c.title}</p>
            <QR value={c.url} size={200} className="mx-auto" />
            <p className="mt-2 break-all text-xs text-zinc-500">{c.url}</p>
            <Button size="sm" className="mt-3 no-print" onClick={() => downloadQr(c.url, c.file)}><Download className="size-4" />PNG</Button>
          </div>
        ))}
      </div>
    </>
  );
}

function PrivacyTab({ cfg, onSaved }: { cfg: Config; onSaved: () => void }) {
  const [days, setDays] = useState(cfg.business.settings.retentionDays);
  const [phone, setPhone] = useState('');
  const [found, setFound] = useState<{ tokens: any[]; appointments: any[] } | null>(null);
  const { busy, run } = useAction();
  return (
    <div className="grid max-w-5xl gap-6 lg:grid-cols-2">
      <Card title="Retention">
        <p className="mb-3 text-sm text-zinc-600">Names, phone numbers and notes older than this are erased automatically. Anonymous counts and timings are kept for reports.</p>
        <div className="flex items-end gap-2">
          <Field label="Keep contact details for (days)"><Input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-32" /></Field>
          <Button variant="primary" busy={busy} onClick={() => run(() => saveBusiness(cfg, { settings: { ...cfg.business.settings, retentionDays: days } }).then(onSaved), 'Retention saved')}>Save</Button>
        </div>
      </Card>
      <Card title="Erase a person's data">
        <p className="mb-3 text-sm text-zinc-600">When someone asks to be forgotten, find them by phone number and erase their name, phone and notes from every token and appointment.</p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => setFound(await api(`/api/admin/privacy/search?phone=${encodeURIComponent(phone)}`))); }}>
          <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Mobile number" inputMode="tel" required />
          <Button type="submit" busy={busy}>Find</Button>
        </form>
        {found && (
          <div className="mt-3 text-sm">
            <p>{found.tokens.length} token(s), {found.appointments.length} appointment(s) found.</p>
            {(found.tokens.length > 0 || found.appointments.length > 0) && (
              <Button variant="danger" className="mt-2" busy={busy} onClick={() => confirm('Erase this person’s contact details? This cannot be undone.') && run(async () => {
                const r = await post('/api/admin/privacy/erase', { phone }); setFound(null); setPhone(''); return r;
              }, 'Erased')}>Erase permanently</Button>
            )}
          </div>
        )}
      </Card>
      <Card title="What QueueLess stores" className="lg:col-span-2">
        <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-600">
          <li>Optional name and phone per token/appointment, token times, and short operational notes. No diagnoses or medical records.</li>
          <li>Public pages and the TV show token numbers only, never names or phone numbers.</li>
          <li>Everything stays on this computer. Nothing is sent to outside services. The optional assistant uses a model running locally.</li>
        </ul>
        <p className="mt-2 flex items-center gap-1.5 text-xs text-zinc-500"><ShieldCheck className="size-4" />QueueLess helps with data minimisation but does not by itself make you compliant with any law. Check your obligations.</p>
      </Card>
    </div>
  );
}

function BackupsTab() {
  const { data, error, reload } = useApi<{ dir: string; encrypted: boolean; files: { name: string; size: number; mtime: number }[] }>('/api/admin/backups');
  const { busy, run } = useAction();
  if (!data) return error ? <ErrorState error={error} /> : <Spinner />;
  return (
    <Card pad={false} title="Backups" actions={<Button size="sm" variant="primary" busy={busy} onClick={() => run(() => post('/api/admin/backups').then(reload), 'Backup created')}><DatabaseBackup className="size-4" />Back up now</Button>}>
      <div className="border-b border-zinc-200 p-4 text-sm text-zinc-600">
        Automatic backups run every few hours to <code className="rounded bg-zinc-100 px-1">{data.dir}</code> and the last 14 are kept.
        {data.encrypted ? ' Backups are encrypted with your QL_BACKUP_KEY.' : ' Backups are not encrypted. Set QL_BACKUP_KEY to encrypt them.'} Copy them to a USB drive or another computer regularly. See docs/OPERATIONS.md to restore.
      </div>
      <Table head={['File', 'Size', 'Created', '']} empty={!data.files.length && <Empty title="No backups yet" />}>
        {data.files.map((f) => (
          <tr key={f.name}><td className="px-3 py-2 font-mono text-xs">{f.name}</td><td className="px-3 py-2">{(f.size / 1024).toFixed(0)} KB</td>
            <td className="px-3 py-2">{new Date(f.mtime).toLocaleString()}</td>
            <td className="px-3 py-2 text-right"><Button size="sm" onClick={() => download(`/api/admin/backups/${f.name}`)}><Download className="size-4" />Download</Button></td></tr>
        ))}
      </Table>
    </Card>
  );
}
