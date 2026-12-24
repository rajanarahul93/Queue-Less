import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';

// ---- HTTP ---------------------------------------------------------------------
export class ApiError extends Error {
  constructor(public status: number, message: string, public code: string) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body === undefined ? 'GET' : 'POST'),
      headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the QueueLess server. Check the Wi-Fi connection.', 'offline');
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, (data as any)?.error ?? `Request failed (${res.status})`, (data as any)?.code ?? 'error');
  return data as T;
}
export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });

// ---- Realtime -------------------------------------------------------------------
let socket: Socket | null = null;
const watched = new Set<string>();
export function getSocket() {
  if (!socket) {
    socket = io({ path: '/socket.io' }); // polling first, then upgrade: works behind proxies that can't pass WebSockets (Vercel)
    // Rooms are lost on reconnect; re-join them.
    socket.on('connect', () => watched.forEach((s) => socket!.emit('watch', s)));
  }
  return socket;
}
export function watchBusiness(slug: string) {
  watched.add(slug);
  const s = getSocket();
  if (s.connected) s.emit('watch', slug);
}

export function useConnection() {
  const [state, setState] = useState(() => ({ socket: getSocket().connected, online: navigator.onLine }));
  useEffect(() => {
    const s = getSocket();
    const update = () => setState({ socket: s.connected, online: navigator.onLine });
    s.on('connect', update); s.on('disconnect', update);
    window.addEventListener('online', update); window.addEventListener('offline', update);
    update(); // the socket may have connected between render and this effect
    return () => { s.off('connect', update); s.off('disconnect', update); window.removeEventListener('online', update); window.removeEventListener('offline', update); };
  }, []);
  return { ...state, live: state.socket && state.online };
}

/** Subscribe to "changed" pushes (debounced) and reconnects. */
export function useLive(onChange: (msg: any) => void, enabled = true) {
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    if (!enabled) return;
    const s = getSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const changed = (msg: any) => { clearTimeout(timer); timer = setTimeout(() => cb.current(msg), 120); };
    const reconnected = () => cb.current({ reconnect: true });
    s.on('changed', changed);
    s.io.on('reconnect', reconnected);
    return () => { clearTimeout(timer); s.off('changed', changed); s.io.off('reconnect', reconnected); };
  }, [enabled]);
}

/**
 * Fetch JSON, refetch on realtime pushes. If `cacheKey` is set, the last good response is kept
 * in localStorage and shown (marked stale) when the server can't be reached.
 */
export function useApi<T = any>(path: string | null, opts: { live?: boolean; cacheKey?: string; intervalMs?: number } = {}) {
  const read = () => {
    if (!opts.cacheKey) return null;
    try { return JSON.parse(localStorage.getItem(opts.cacheKey) ?? 'null') as { data: T; at: number } | null; } catch { return null; }
  };
  const [data, setData] = useState<T | null>(() => read()?.data ?? null);
  const [syncedAt, setSyncedAt] = useState<number | null>(() => read()?.at ?? null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    try {
      const d = await api<T>(path);
      if (my !== seq.current) return;
      setData(d); setError(null); setSyncedAt(Date.now());
      if (opts.cacheKey) localStorage.setItem(opts.cacheKey, JSON.stringify({ data: d, at: Date.now() }));
    } catch (e) {
      if (my !== seq.current) return;
      setError(e as ApiError);
      // The server says it no longer exists (e.g. a clinic that was removed): don't keep showing the saved copy.
      if ((e as ApiError).status === 404) { setData(null); if (opts.cacheKey) localStorage.removeItem(opts.cacheKey); }
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [path, opts.cacheKey]);

  useEffect(() => { setLoading(!!path); reload(); }, [reload]);
  useLive(reload, !!opts.live && !!path);
  useEffect(() => {
    if (!opts.intervalMs) return;
    const t = setInterval(reload, opts.intervalMs);
    return () => clearInterval(t);
  }, [reload, opts.intervalMs]);
  // Refresh when the tab becomes visible again (phones suspend background tabs).
  useEffect(() => {
    const v = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', v);
    return () => document.removeEventListener('visibilitychange', v);
  }, [reload]);

  return { data, error, loading, reload, syncedAt, stale: !!error && !!data, setData };
}

// ---- Toasts -----------------------------------------------------------------------
type Toast = { id: number; kind: 'ok' | 'error' | 'info'; text: string };
let toasts: Toast[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function toast(text: string, kind: Toast['kind'] = 'ok') {
  const id = Date.now() + Math.random();
  toasts = [...toasts, { id, kind, text }].slice(-4);
  emit();
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); emit(); }, kind === 'error' ? 6000 : 3000);
}
export const toastError = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');
export const useToasts = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => toasts);

/** Wrap an async action: shows errors as toasts, tracks busy state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try { const r = await fn(); if (ok) toast(ok); return r; } catch (e) { toastError(e); return undefined; } finally { setBusy(false); }
  }, []);
  return { busy, run };
}

// ---- Formatting -------------------------------------------------------------------
export const fmtTime = (t: number | null | undefined, tz?: string) =>
  t == null ? '—' : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', timeZone: tz });
export const fmtDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fmtMin = (m: number | null | undefined) => {
  if (m == null) return '—';
  if (m < 1) return '< 1 min';
  if (m < 60) return `${Math.round(m)} min`;
  return `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
};
export const fmtNum = (n: number | null | undefined, digits = 0) => (n == null ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: digits }));
export const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return fmtTime(t);
};
export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const addDays = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const STATUS_LABEL: Record<string, string> = {
  waiting: 'Waiting', called: 'Called', serving: 'Being served', completed: 'Completed', skipped: 'Skipped',
  cancelled: 'Cancelled', no_show: 'No-show', booked: 'Booked', checked_in: 'Checked in',
};

/** Hold a state across reloads (e.g. which counter this computer is). */
export function useLocal<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => { try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : initial; } catch { return initial; } });
  useEffect(() => { localStorage.setItem(key, JSON.stringify(v)); }, [key, v]);
  return [v, setV] as const;
}

export function useNow(ms = 30_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

export function download(url: string) {
  const a = document.createElement('a');
  a.href = url; a.rel = 'noopener'; a.click();
}
