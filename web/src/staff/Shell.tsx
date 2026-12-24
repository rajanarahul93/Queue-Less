import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useOutletContext } from 'react-router';
import { BarChart3, Bot, CalendarDays, ClipboardList, ExternalLink, LayoutDashboard, LogOut, Menu, Monitor, KeyRound, Settings, Stethoscope, Users } from 'lucide-react';
import { post, useAction, useApi } from '../lib';
import { Button, ConnectionPill, Field, Input, Logo, Modal, Spinner, cx } from '../ui';

export type Me = {
  user: { id: number; name: string; email: string; role: 'admin' | 'receptionist' | 'staff'; is_owner: number; business_id: number };
  perms: string[];
  business: { id: number; slug: string; name: string; logo: string | null; timezone: string; aiEnabled: boolean };
};
export const useMe = () => useOutletContext<{ me: Me; reloadMe: () => void }>();
export const can = (me: Me, p: string) => me.perms.includes(p);

const NAV = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, perm: 'queue.view', end: true },
  { to: '/app/queue', label: 'Reception', icon: Users, perm: 'queue.create' },
  { to: '/app/counter', label: 'My counter', icon: Stethoscope, perm: 'queue.serve' },
  { to: '/app/appointments', label: 'Appointments', icon: CalendarDays, perm: 'queue.view' },
  { to: '/app/analytics', label: 'Analytics', icon: BarChart3, perm: 'analytics.view' },
  { to: '/app/assistant', label: 'Assistant', icon: Bot, perm: 'ai.use', ai: true },
  { to: '/app/audit', label: 'Audit log', icon: ClipboardList, perm: 'audit.view' },
  { to: '/app/settings', label: 'Settings', icon: Settings, perm: 'settings.manage' },
];

export default function Shell() {
  const nav = useNavigate();
  const loc = useLocation();
  const { data: me, error, reload } = useApi<Me>('/api/auth/me');
  const [menu, setMenu] = useState(false);
  const [pw, setPw] = useState(false);
  useEffect(() => { if (error?.status === 401) nav(`/login?next=${encodeURIComponent(loc.pathname)}`, { replace: true }); }, [error, nav, loc.pathname]);
  useEffect(() => setMenu(false), [loc.pathname]);
  if (!me) return error && error.status !== 401 ? <div className="p-10 text-center text-red-700">{error.message}</div> : <Spinner />;

  const items = NAV.filter((n) => can(me, n.perm) && (!n.ai || me.business.aiEnabled || can(me, 'settings.manage')));
  const logout = async () => { await post('/api/auth/logout'); nav('/login', { replace: true }); };

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-3">
      <div className="mb-4 flex items-center gap-2.5 px-2 pt-1">
        <Logo src={me.business.logo} name={me.business.name} size="sm" />
        <div className="min-w-0"><p className="truncate text-sm font-semibold">{me.business.name}</p><p className="truncate text-xs text-zinc-500">{me.user.name} · {me.user.role}</p></div>
      </div>
      {items.map((n) => (
        <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium', isActive ? 'bg-zinc-200 text-zinc-950' : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900')}>
          <n.icon className="size-4" />{n.label}
        </NavLink>
      ))}
      <div className="mt-auto space-y-1 border-t border-zinc-200 pt-3">
        <a href={`/display/${me.business.slug}`} target="_blank" rel="noopener" className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-zinc-600 hover:bg-zinc-100"><Monitor className="size-4" />Waiting-room display<ExternalLink className="ml-auto size-3" /></a>
        <a href={`/b/${me.business.slug}`} target="_blank" rel="noopener" className="flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-zinc-600 hover:bg-zinc-100"><Users className="size-4" />Patient page<ExternalLink className="ml-auto size-3" /></a>
        <button onClick={() => setPw(true)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-zinc-600 hover:bg-zinc-100"><KeyRound className="size-4" />Change password</button>
        <button onClick={logout} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-zinc-600 hover:bg-zinc-100"><LogOut className="size-4" />Sign out</button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15rem_1fr]">
      <aside className="no-print sticky top-0 hidden h-screen border-r border-zinc-200 bg-white lg:block">{sidebar}</aside>
      {menu && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-black/50" onClick={() => setMenu(false)} /><aside className="absolute inset-y-0 left-0 w-64 bg-white shadow-xl">{sidebar}</aside></div>}
      <div className="min-w-0">
        <div className="no-print sticky top-0 z-30 flex h-12 items-center justify-between border-b border-zinc-200 bg-white/90 px-4 backdrop-blur">
          <button className="rounded p-1.5 hover:bg-zinc-100 lg:hidden" onClick={() => setMenu(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <span className="text-sm font-medium lg:hidden">{me.business.name}</span>
          <span className="hidden lg:block" />
          <ConnectionPill />
        </div>
        <main className="mx-auto max-w-7xl p-4 lg:p-6"><Outlet context={{ me, reloadMe: reload }} /></main>
      </div>
      <PasswordModal open={pw} onClose={() => setPw(false)} />
    </div>
  );
}

function PasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const { busy, run } = useAction();
  return (
    <Modal open={open} onClose={onClose} title="Change password" footer={<>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" busy={busy} onClick={() => run(async () => { await post('/api/auth/password', { current, next }); setCurrent(''); setNext(''); onClose(); }, 'Password changed. Other devices were signed out.')}>Save</Button>
    </>}>
      <div className="space-y-3">
        <Field label="Current password"><Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" /></Field>
        <Field label="New password" hint="At least 8 characters."><Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" /></Field>
      </div>
    </Modal>
  );
}
