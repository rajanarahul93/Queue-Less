import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Bell, BellOff, Clock, MapPin, Users, ArrowLeft, RefreshCw, AlertTriangle } from 'lucide-react';
import { ago, fmtMin, fmtTime, post, useAction, useApi, useNow, watchBusiness } from '../lib';
import { Button, ConnectionPill, ErrorState, Logo, Spinner, StatusBadge, cx } from '../ui';

type TokenView = {
  publicId: string; code: string; status: string; service: { name: string }; counter: string | null; ahead: number;
  estimateMin: number | null; beyondClose: boolean; noCounterOpen: boolean; nowServing: { code: string; status: string; counter: string | null }[];
  createdAt: number; calledAt: number | null; callCount: number; canCancel: boolean;
  business: { name: string; slug: string; phone: string; address: string; logo: string | null; notifyWhenAhead: number };
};

async function notify(title: string, body: string, url: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag: 'queueless-token', data: { url }, icon: '/icon.svg' });
    else new Notification(title, { body, icon: '/icon.svg' });
  } catch { /* some browsers block notifications from non-secure origins */ }
}

// One AudioContext, unlocked by a tap on "Turn on alerts" (browsers block sound until the user interacts).
let audio: AudioContext | null = null;
function beep() {
  if (!audio) return;
  try {
    [0, 0.25].forEach((t) => {
      const o = audio!.createOscillator(), g = audio!.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audio!.destination);
      g.gain.setValueAtTime(0.25, audio!.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, audio!.currentTime + t + 0.2);
      o.start(audio!.currentTime + t); o.stop(audio!.currentTime + t + 0.2);
    });
  } catch { /* audio unavailable */ }
}

export default function TokenPage() {
  const { pid = '' } = useParams();
  const { data: t, error, reload, syncedAt, stale } = useApi<TokenView>(`/api/public/t/${pid}`, { live: true, cacheKey: `ql_token_${pid}`, intervalMs: 60_000 });
  const [perm, setPerm] = useState(() => ('Notification' in window ? Notification.permission : 'denied'));
  const [alertsOn, setAlertsOn] = useState(false);
  const enableAlerts = async () => {
    try { audio ??= new AudioContext(); await audio.resume(); beep(); } catch { /* no audio */ }
    navigator.vibrate?.(50);
    // Browsers only allow notifications on HTTPS or localhost; on plain-HTTP Wi-Fi we rely on sound + vibration.
    if ('Notification' in window && window.isSecureContext && Notification.permission === 'default') setPerm(await Notification.requestPermission());
    setAlertsOn(true);
  };
  const { busy, run } = useAction();
  const prev = useRef<TokenView | null>(null);
  useNow(30_000);

  useEffect(() => { if (t) watchBusiness(t.business.slug); }, [t?.business.slug]);

  useEffect(() => {
    if (!t) return;
    const p = prev.current;
    if (p && p.publicId === t.publicId) {
      if (t.status === 'called' && (p.status !== 'called' || t.callCount > p.callCount)) {
        notify(`It's your turn — ${t.code}`, `Please go to ${t.counter ?? 'the counter'} now.`, `/t/${t.publicId}`);
        navigator.vibrate?.([300, 150, 300, 150, 600]);
        beep();
      } else if (t.status === 'waiting' && t.ahead <= t.business.notifyWhenAhead && p.ahead > t.business.notifyWhenAhead) {
        notify(`Almost your turn — ${t.code}`, `${t.ahead === 0 ? 'You are next' : `${t.ahead} ahead of you`}. Please be near ${t.business.name}.`, `/t/${t.publicId}`);
        navigator.vibrate?.(200);
      }
    }
    prev.current = t;
  }, [t]);

  if (!t) return error ? <div className="mx-auto max-w-lg p-4"><ErrorState error={error} onRetry={reload} /></div> : <Spinner />;

  const called = t.status === 'called';
  const done = ['completed', 'cancelled', 'no_show'].includes(t.status);

  return (
    <div className="mx-auto min-h-screen max-w-lg px-4 pb-16 pt-4">
      <div className="mb-4 flex items-center justify-between">
        <Link to={`/b/${t.business.slug}`} className="inline-flex items-center gap-1 text-sm text-zinc-500"><ArrowLeft className="size-4" />{t.business.name}</Link>
        <ConnectionPill syncedAt={syncedAt} />
      </div>

      {stale && (
        <div className="mb-4 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" role="status">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>Can't reach the clinic's server. This is what we last saw {syncedAt ? ago(syncedAt) : ''} and may be outdated.</span>
        </div>
      )}

      <div className={cx('rounded-2xl p-6 text-center ring-1', called ? 'bg-sky-600 text-white ring-sky-700' : 'bg-white ring-zinc-200')} aria-live="assertive">
        <div className="mb-2 flex items-center justify-center gap-2">
          <Logo src={t.business.logo} name={t.business.name} size="sm" />
          <span className={cx('text-sm', called ? 'text-sky-100' : 'text-zinc-500')}>{t.service.name}</span>
        </div>
        <p className={cx('text-xs font-medium uppercase tracking-widest', called ? 'text-sky-100' : 'text-zinc-500')}>Your token</p>
        <p className="my-1 font-mono text-6xl font-bold tracking-tight tabular">{t.code}</p>
        {called ? (
          <div className="mt-3">
            <p className="text-2xl font-semibold">It's your turn</p>
            <p className="mt-1 flex items-center justify-center gap-1.5 text-lg"><MapPin className="size-5" />Go to {t.counter ?? 'the counter'}</p>
          </div>
        ) : <div className="mt-2"><StatusBadge status={t.status} /></div>}
      </div>

      {t.status === 'waiting' && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-white p-4 ring-1 ring-zinc-200">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500"><Users className="size-3.5" />Ahead of you</p>
            <p className="mt-1 text-3xl font-semibold tabular">{t.ahead}</p>
          </div>
          <div className="rounded-xl bg-white p-4 ring-1 ring-zinc-200">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-zinc-500"><Clock className="size-3.5" />Estimated wait</p>
            <p className="mt-1 text-3xl font-semibold tabular">{t.noCounterOpen ? '—' : t.estimateMin === 0 ? 'Now' : `~${fmtMin(t.estimateMin)}`}</p>
          </div>
          <p className="col-span-2 text-xs text-zinc-500">
            {t.noCounterOpen ? 'No counter has started for this service yet. The estimate appears once one opens.'
              : 'An estimate, not a promise: it updates as the queue moves.'}
            {t.beyondClose && ' It may run past closing time today — please check with reception.'}
          </p>
        </div>
      )}

      {t.status === 'skipped' && <p className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">You were called but missed your turn. Please speak to reception to be put back in the queue.</p>}
      {t.status === 'serving' && <p className="mt-4 rounded-lg bg-violet-50 p-3 text-sm text-violet-900 ring-1 ring-violet-200">You are being served at {t.counter}.</p>}
      {done && <p className="mt-4 rounded-lg bg-zinc-100 p-3 text-sm text-zinc-700">This token is closed. Thank you for visiting {t.business.name}.</p>}

      {t.nowServing.length > 0 && !done && (
        <div className="mt-4 rounded-xl bg-white p-4 ring-1 ring-zinc-200">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-zinc-500">Now serving · {t.service.name}</p>
          <div className="flex flex-wrap gap-2">
            {t.nowServing.map((n) => <span key={n.code} className="rounded-lg bg-zinc-100 px-3 py-1.5 font-mono font-semibold">{n.code}<span className="ml-2 font-sans text-xs font-normal text-zinc-500">{n.counter}</span></span>)}
          </div>
        </div>
      )}

      {!done && (
        <div className="mt-6 space-y-2">
          {!alertsOn ? (
            <Button className="w-full" size="lg" onClick={enableAlerts}><Bell className="size-4" />Turn on alerts for my turn</Button>
          ) : (
            <p className="text-center text-sm text-emerald-700"><Bell className="mr-1 inline size-4" />
              Alerts on: {perm === 'granted' ? 'notification, ' : ''}sound and vibration while this page is open.</p>
          )}
          {alertsOn && perm === 'denied' && <p className="flex items-center justify-center gap-1 text-center text-xs text-zinc-500"><BellOff className="size-3" />Pop-up notifications are blocked by this browser; sound and vibration still work.</p>}
          <p className="text-center text-xs text-zinc-500">Keep this page open, or bookmark it. Issued {fmtTime(t.createdAt)}.</p>
          <div className="flex gap-2 pt-2">
            <Button variant="ghost" className="flex-1" onClick={reload}><RefreshCw className="size-4" />Refresh</Button>
            {t.canCancel && <Button variant="danger" className="flex-1" busy={busy} onClick={() => confirm('Leave the queue? You will lose your place.') && run(() => post(`/api/public/t/${pid}/cancel`).then(reload), 'You have left the queue')}>Leave queue</Button>}
          </div>
        </div>
      )}
    </div>
  );
}
