import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import { Maximize, Volume2, WifiOff } from 'lucide-react';
import { getSocket, useApi, useConnection, useNow, watchBusiness } from '../lib';
import { cx } from '../ui';

type DisplayView = {
  name: string; logo: string | null; isOpen: boolean; onBreak: boolean; layout: 'split' | 'grid'; sound: boolean; message: string;
  active: { code: string; status: string; called_at: number; call_count: number; counter: string | null }[];
  services: { id: number; name: string; next: string[]; waiting: number }[];
  recent: { code: string }[];
};

function chime() {
  const ctx = new AudioContext();
  [659, 880].forEach((f, i) => {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
    const t = ctx.currentTime + i * 0.35;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    o.start(t); o.stop(t + 0.6);
  });
}
function announce(code: string, counter: string | null) {
  if (!('speechSynthesis' in window)) return;
  const spoken = code.replace('-', ' ').replace(/\b0+(\d)/, '$1'); // "A-012" -> "A 12"
  const u = new SpeechSynthesisUtterance(`Token ${spoken}${counter ? `, please go to ${counter}` : ''}`);
  u.rate = 0.9;
  setTimeout(() => speechSynthesis.speak(u), 900);
}

export default function Display() {
  const { slug = '' } = useParams();
  useEffect(() => watchBusiness(slug), [slug]);
  const { data: d, syncedAt } = useApi<DisplayView>(`/api/public/b/${slug}/display`, { live: true, cacheKey: `ql_display_${slug}`, intervalMs: 5 * 60_000 });
  const conn = useConnection();
  const [armed, setArmed] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const soundRef = useRef(false);
  soundRef.current = armed && !!d?.sound;
  const now = useNow(15_000);

  useEffect(() => {
    const s = getSocket();
    const on = (msg: any) => {
      if (!msg?.called) return;
      setFlash(msg.called.code);
      setTimeout(() => setFlash(null), 8000);
      if (soundRef.current) { try { chime(); announce(msg.called.code, msg.called.counter); } catch { /* audio blocked */ } }
    };
    s.on('changed', on);
    return () => { s.off('changed', on); };
  }, []);

  // Keep the screen awake on TVs/tablets that support it.
  useEffect(() => {
    let lock: any;
    (navigator as any).wakeLock?.request('screen').then((l: any) => (lock = l)).catch(() => {});
    return () => lock?.release?.();
  }, []);

  if (!d) return <div className="flex h-screen items-center justify-center bg-zinc-50 text-2xl text-zinc-500">Loading display…</div>;

  const start = () => {
    setArmed(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
    if (d.sound) { try { chime(); } catch { /* */ } }
  };

  const Serving = (
    <section className="flex flex-col">
      <h2 className="mb-[1vw] text-[2vw] font-medium text-zinc-500">Now serving</h2>
      {d.active.length === 0 ? <p className="text-[2.5vw] text-zinc-500">{d.isOpen ? 'Please wait to be called' : 'Closed'}</p> : (
        <div className={cx('grid gap-4', d.layout === 'grid' ? 'grid-cols-3' : 'grid-cols-1')}>
          {d.active.slice(0, d.layout === 'grid' ? 9 : 5).map((a) => (
            <div key={a.code} className={cx('slide-in flex items-center justify-between rounded-[1.4vw] px-[2vw] py-[1.4vw] ring-1 transition-colors',
              flash === a.code ? 'bg-brand-700 text-white ring-brand-700' : a.status === 'called' ? 'bg-white ring-brand-100' : 'bg-white ring-zinc-200')}>
              <span className={cx('text-[5.5vw] font-bold leading-none tabular', a.status === 'called' ? 'led' : 'text-zinc-600')}>{a.code}</span>
              <span className="text-right text-[2.6vw] font-medium leading-tight">{a.counter ?? ''}{a.status === 'serving' && <span className="block text-[1.4vw] text-zinc-500">In progress</span>}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-50 p-[2vw] text-zinc-900">
      <header className="mb-[2vw] flex items-center justify-between">
        <div className="flex items-center gap-4">
          {d.logo && <img src={d.logo} alt="" className="h-[4vw] w-[4vw] rounded-xl object-cover" />}
          <h1 className="text-[2.6vw] font-bold">{d.name}</h1>
        </div>
        <div className="flex items-center gap-6 text-[2vw] tabular text-zinc-600">
          {!conn.live && <span className="flex items-center gap-2 text-[1.3vw] text-amber-700"><WifiOff className="size-[1.6vw]" />Reconnecting{syncedAt ? ` · last update ${new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>}
          {new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </header>

      <main className={cx('grid min-h-0 flex-1 gap-[2vw]', d.layout === 'grid' ? 'grid-cols-1' : 'grid-cols-[3fr_2fr]')}>
        {Serving}
        {d.layout === 'split' && (
          <section className="min-h-0 rounded-[1.4vw] bg-white p-[1.6vw] ring-1 ring-zinc-200">
            <h2 className="mb-[1vw] text-[2vw] font-medium text-zinc-500">Up next</h2>
            <div className="space-y-[1.4vw]">
              {d.services.filter((s) => s.next.length).map((s) => (
                <div key={s.id}>
                  <p className="mb-[0.5vw] text-[1.5vw] text-zinc-600">{s.name}<span className="text-zinc-500">, {s.waiting} waiting</span></p>
                  <div className="flex flex-wrap gap-2">{s.next.map((c) => <span key={c} className="rounded-[0.6vw] bg-zinc-100 px-[0.9vw] py-[0.2vw] text-[2.6vw] font-bold tabular">{c}</span>)}</div>
                </div>
              ))}
              {!d.services.some((s) => s.next.length) && <p className="text-[1.8vw] text-zinc-500">No one waiting</p>}
            </div>
          </section>
        )}
      </main>

      <footer className="mt-[1.5vw] flex items-center justify-between gap-6 text-[1.4vw] text-zinc-500">
        <div className="flex min-w-0 items-center gap-3">
          {d.recent.length > 0 && <><span className="shrink-0">Completed</span><span className="truncate font-bold tabular text-zinc-600">{d.recent.map((r) => r.code).join(',  ')}</span></>}
        </div>
        {d.message && <p className="shrink-0 text-zinc-700">{d.message}</p>}
      </footer>

      {!armed && (
        <button onClick={start} className="fixed bottom-4 right-4 flex items-center gap-2 rounded-xl bg-zinc-100 px-4 py-3 text-sm text-zinc-900 ring-1 ring-zinc-300 hover:bg-zinc-200">
          <Maximize className="size-4" />{d.sound && <Volume2 className="size-4" />}Click to go full screen{d.sound ? ' and enable sound' : ''}
        </button>
      )}
    </div>
  );
}
