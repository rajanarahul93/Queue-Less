import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Search, ChevronRight, LogIn } from 'lucide-react';
import { useApi } from '../lib';
import { Input, Logo, Spinner, Empty } from '../ui';
import { SearchArt } from '../art';

export default function Home() {
  const nav = useNavigate();
  const status = useApi<{ needsSetup: boolean }>('/api/public/setup-status');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => { const t = setTimeout(() => setDebounced(q), 200); return () => clearTimeout(t); }, [q]);
  const results = useApi<{ slug: string; name: string; category: string; address: string; logo: string | null }[]>(`/api/public/search?q=${encodeURIComponent(debounced)}`);
  useEffect(() => { if (status.data?.needsSetup) nav('/setup', { replace: true }); }, [status.data, nav]);

  const mine = (() => { try { return JSON.parse(localStorage.getItem('ql_my_tokens') ?? '[]') as { pid: string; code: string; name: string; at: number }[]; } catch { return []; } })()
    .filter((t) => Date.now() - t.at < 16 * 3600_000);

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-10">
      <div className="mb-8 flex items-center gap-3">
        <img src="/icon.svg" alt="" className="size-10" />
        <div>
          <h1 className="text-xl font-semibold tracking-tight">QueueLess</h1>
          <p className="text-sm text-zinc-500">Join a queue, book a visit, see your turn.</p>
        </div>
      </div>

      {mine.length > 0 && (
        <div className="mb-6 rounded-xl bg-brand-50 p-4 ring-1 ring-brand-100">
          <p className="mb-2 text-sm font-medium text-brand-800">Your tokens today</p>
          {mine.map((t) => (
            <Link key={t.pid} to={`/t/${t.pid}`} className="flex items-center justify-between rounded-lg bg-white px-3 py-2 ring-1 ring-brand-100 mb-1.5 last:mb-0">
              <span className="font-mono font-semibold">{t.code}</span><span className="text-sm text-zinc-600">{t.name}</span><ChevronRight className="size-4 text-zinc-400" />
            </Link>
          ))}
        </div>
      )}

      <label className="relative block">
        <span className="sr-only">Search for a clinic or lab</span>
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search clinic, lab or area" className="h-12 pl-9 text-base" autoFocus />
      </label>

      <div className="mt-4 space-y-2">
        {results.loading && !results.data ? <Spinner /> : results.data?.length ? results.data.map((b) => (
          <Link key={b.slug} to={`/b/${b.slug}`} className="flex items-center gap-3 rounded-xl bg-white p-3 ring-1 ring-zinc-200 hover:ring-brand-500">
            <Logo src={b.logo} name={b.name} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{b.name}</p>
              <p className="truncate text-sm text-zinc-500">{b.address || b.category}</p>
            </div>
            <ChevronRight className="size-4 text-zinc-400" />
          </Link>
        )) : <Empty icon={<SearchArt />} title="No match">Check the spelling, or scan the QR code at the reception desk.</Empty>}
      </div>

      <div className="mt-10 text-center">
        <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-800"><LogIn className="size-4" />Staff sign in</Link>
      </div>
    </div>
  );
}
