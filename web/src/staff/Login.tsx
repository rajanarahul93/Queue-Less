import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { post, useAction, useApi } from '../lib';
import { Button, Field, Input } from '../ui';

export default function Login() {
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, run } = useAction();
  const status = useApi<{ needsSetup: boolean; signupOpen: boolean }>('/api/public/setup-status');
  const next = sp.get('next')?.startsWith('/app') ? sp.get('next')! : '/app';

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form className="w-full max-w-sm space-y-4" onSubmit={(e) => { e.preventDefault(); run(async () => { await post('/api/auth/login', { email, password }); nav(next, { replace: true }); }); }}>
        <div className="mb-6 text-center">
          <img src="/icon.svg" alt="" className="mx-auto mb-3 size-12" />
          <h1 className="text-xl font-semibold">Sign in to QueueLess</h1>
          <p className="text-sm text-zinc-500">For clinic and lab staff</p>
        </div>
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" autoFocus /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" busy={busy}>Sign in</Button>
        <p className="text-center text-xs text-zinc-500">Forgot your password? Ask your clinic’s admin to reset it.</p>
        <div className="flex justify-between pt-4 text-sm">
          <Link to="/" className="text-zinc-500 hover:text-zinc-800">← Patient page</Link>
          {status.data?.signupOpen && <Link to="/setup" className="text-brand-700 hover:underline">Create a workspace</Link>}
        </div>
      </form>
    </div>
  );
}
