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
  useEffect(() => { // the TV keeps its own high-contrast palette (see index.css)
    document.documentElement.classList.add('tv');
    return () => document.documentElement.classList.remove('tv');
  }, []);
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

  if (!d) return <div className="flex h-screen items-center justify-center bg-zinc-950 text-2xl text-zinc-400">Loading display…</div>;

  const start = () => {
    setArmed(true);
    document.documentElement.requestFullscreen?.().catch(() => {});
    if (d.sound) { try { chime(); } catch { /* */ } }
  };

  const Serving = (
    <section className="flex flex-col">
      <h2 className="mb-4 text-[2.2vw] font-semibold uppercase tracking-widest text-teal-300">Now serving</h2>
      {d.active.length === 0 ? <p className="text-[2.5vw] text-zinc-500">{d.isOpen ? 'Please wait to be called' : 'Closed'}</p> : (
        <div className={cx('grid gap-4', d.layout === 'grid' ? 'grid-cols-3' : 'grid-cols-1')}>
          {d.active.slice(0, d.layout === 'grid' ? 9 : 5).map((a) => (
            <div key={a.code} className={cx('flex items-center justify-between rounded-2xl px-[2vw] py-[1.4vw] transition-colors',
              flash === a.code ? 'bg-teal-400 text-zinc-950' : a.status === 'called' ? 'bg-teal-700/60' : 'bg-zinc-800')}>
              <span className="font-mono text-[5.5vw] font-bold leading-none tabular">{a.code}</span>
              <span className="text-right text-[2.6vw] font-medium leading-tight">{a.counter ?? ''}{a.status === 'serving' && <span className="block text-[1.4vw] opacity-60">in progress</span>}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-zinc-950 p-[2vw] text-white">
      <header className="mb-[2vw] flex items-center justify-between">
        <div className="flex items-center gap-4">
          {d.logo && <img src={d.logo} alt="" className="h-[4vw] w-[4vw] rounded-xl object-cover" />}
          <h1 className="text-[2.6vw] font-semibold">{d.name}</h1>
        </div>
        <div className="flex items-center gap-6 text-[2vw] tabular text-zinc-300">
          {!conn.live && <span className="flex items-center gap-2 text-[1.3vw] text-amber-400"><WifiOff className="size-[1.6vw]" />Reconnecting{syncedAt ? ` · last update ${new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>}
          {new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </div>
      </header>

      <main className={cx('grid min-h-0 flex-1 gap-[2vw]', d.layout === 'grid' ? 'grid-cols-1' : 'grid-cols-[3fr_2fr]')}>
        {Serving}
        {d.layout === 'split' && (
          <section className="min-h-0 rounded-2xl bg-zinc-900 p-[1.6vw]">
            <h2 className="mb-4 text-[1.8vw] font-semibold uppercase tracking-widest text-zinc-400">Up next</h2>
            <div className="space-y-[1.4vw]">
              {d.services.filter((s) => s.next.length).map((s) => (
                <div key={s.id}>
                  <p className="mb-1.5 text-[1.4vw] text-zinc-400">{s.name} · {s.waiting} waiting</p>
                  <div className="flex flex-wrap gap-2">{s.next.map((c) => <span key={c} className="rounded-lg bg-zinc-800 px-3 py-1 font-mono text-[2.4vw] font-semibold tabular">{c}</span>)}</div>
                </div>
              ))}
              {!d.services.some((s) => s.next.length) && <p className="text-[1.8vw] text-zinc-500">No one waiting</p>}
            </div>
          </section>
        )}
      </main>

      <footer className="mt-[1.5vw] flex items-center justify-between gap-6 text-[1.4vw] text-zinc-400">
        <div className="flex min-w-0 items-center gap-3">
          {d.recent.length > 0 && <><span className="shrink-0 uppercase tracking-wider">Completed</span><span className="truncate font-mono">{d.recent.map((r) => r.code).join('  ·  ')}</span></>}
        </div>
        {d.message && <p className="shrink-0 text-zinc-300">{d.message}</p>}
      </footer>

      {!armed && (
        <button onClick={start} className="fixed bottom-4 right-4 flex items-center gap-2 rounded-xl bg-white/10 px-4 py-3 text-sm text-white backdrop-blur hover:bg-white/20">
          <Maximize className="size-4" />{d.sound && <Volume2 className="size-4" />}Click to go full screen{d.sound ? ' and enable sound' : ''}
        </button>
      )}
    </div>
  );
}
