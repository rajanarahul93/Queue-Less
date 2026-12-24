import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { post, useAction, useApi } from '../lib';
import { Button, Card, Field, Input, Select } from '../ui';

const CATEGORIES = [['clinic', 'Clinic'], ['diagnostic_lab', 'Diagnostic laboratory'], ['dental', 'Dental clinic'], ['consultation', 'Consultation centre'], ['salon', 'Salon / spa'], ['auto_service', 'Vehicle service centre'], ['government', 'Government service centre'], ['repair', 'Repair shop'], ['other', 'Other']];

export default function Setup() {
  const nav = useNavigate();
  const status = useApi<{ needsSetup: boolean; signupOpen: boolean; setupKeyRequired?: boolean }>('/api/public/setup-status');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [f, setF] = useState({ name: '', category: 'clinic', address: '', phone: '', timezone: tz, owner: '', email: '', password: '', setupKey: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const { busy, run } = useAction();
  const zones = (Intl as any).supportedValuesOf?.('timeZone') as string[] | undefined;

  if (status.data && !status.data.signupOpen) {
    return <div className="mx-auto max-w-md p-10 text-center"><p className="font-medium">This server already has a workspace.</p><p className="mt-1 text-sm text-zinc-500">Ask the owner for a staff account.</p><Link className="mt-4 inline-block text-brand-700 underline" to="/login">Sign in</Link></div>;
  }

  const submit = () => run(async () => {
    await post('/api/auth/setup', { business: { name: f.name, category: f.category, address: f.address, phone: f.phone, timezone: f.timezone }, owner: { name: f.owner, email: f.email, password: f.password }, setupKey: f.setupKey || undefined });
    nav('/app/settings?welcome=1', { replace: true });
  });

  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="mb-6 flex items-center gap-3">
        <img src="/icon.svg" alt="" className="size-10" />
        <div><h1 className="text-xl font-semibold">Set up QueueLess</h1><p className="text-sm text-zinc-500">Takes about two minutes. You can change everything later.</p></div>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-4">
        <Card title="1. Your business">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business name" className="sm:col-span-2"><Input value={f.name} onChange={set('name')} required minLength={2} placeholder="e.g. Sunrise Diagnostics" /></Field>
            <Field label="Type"><Select value={f.category} onChange={set('category')}>{CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
            <Field label="Time zone">
              {zones ? <Select value={f.timezone} onChange={set('timezone')}>{zones.map((z) => <option key={z}>{z}</option>)}</Select> : <Input value={f.timezone} onChange={set('timezone')} />}
            </Field>
            <Field label="Address (shown to patients)" className="sm:col-span-2"><Input value={f.address} onChange={set('address')} /></Field>
            <Field label="Public phone number"><Input value={f.phone} onChange={set('phone')} inputMode="tel" /></Field>
          </div>
        </Card>
        <Card title="2. Owner account">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Your name"><Input value={f.owner} onChange={set('owner')} required /></Field>
            <Field label="Email (used to sign in)"><Input type="email" value={f.email} onChange={set('email')} required autoComplete="username" /></Field>
            <Field label="Password" hint="At least 8 characters." className="sm:col-span-2"><Input type="password" value={f.password} onChange={set('password')} required minLength={8} autoComplete="new-password" /></Field>
            {status.data?.setupKeyRequired && <Field label="Setup key" hint="Set by whoever installed this server (QL_SETUP_KEY). It stops strangers from claiming it." className="sm:col-span-2"><Input type="password" value={f.setupKey} onChange={set('setupKey')} required autoComplete="off" /></Field>}
          </div>
        </Card>
        <p className="text-sm text-zinc-500">We'll start you with Monday–Saturday 9:00–18:00 (lunch 13:00–14:00), one service and one room. Next you'll add your real services, rooms and staff.</p>
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>Create workspace</Button>
      </form>
    </div>
  );
}
