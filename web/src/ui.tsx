import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, Wifi, WifiOff, X } from 'lucide-react';
import { STATUS_LABEL, useConnection, useToasts } from './lib';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'tint' | 'secondary' | 'ghost' | 'danger' | 'success';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 font-semibold',
  tint: 'bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-100 hover:bg-brand-100 font-semibold', // marigold, quieter: for actions repeated in a list
  secondary: 'bg-zinc-100 text-zinc-800 ring-1 ring-inset ring-zinc-300 hover:bg-zinc-200',
  ghost: 'text-zinc-700 hover:bg-zinc-100',
  danger: 'text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 font-semibold',
};
const sizes = { sm: 'h-8 px-3 text-sm gap-1.5', md: 'h-10 px-4 text-sm gap-2', lg: 'h-12 px-5 text-base gap-2', xl: 'h-16 px-6 text-lg gap-3' };

export function Button({ variant = 'secondary', size = 'md', busy, className, children, disabled, ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof sizes; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={disabled || busy}
      className={cx('inline-flex items-center justify-center rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed select-none', variants[variant], sizes[size], className)}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ className, children, title, actions, pad = true }: { className?: string; children: ReactNode; title?: ReactNode; actions?: ReactNode; pad?: boolean }) {
  return (
    <section className={cx('rounded-xl bg-white ring-1 ring-zinc-200', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-3 border-b border-zinc-200 px-4 py-3">
          <h2 className="text-sm font-semibold text-zinc-900">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

const statusStyle: Record<string, string> = {
  waiting: 'bg-zinc-100 text-zinc-700 ring-zinc-300',
  called: 'bg-brand-50 text-brand-700 ring-brand-100',
  serving: 'bg-sky-50 text-sky-800 ring-sky-200',
  completed: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  checked_in: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  booked: 'bg-violet-50 text-violet-800 ring-violet-200',
  skipped: 'bg-zinc-100 text-zinc-700 ring-zinc-300',
  cancelled: 'bg-zinc-100 text-zinc-500 ring-zinc-200',
  no_show: 'bg-red-50 text-red-700 ring-red-200',
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge className={statusStyle[status]}>{STATUS_LABEL[status] ?? status}</Badge>;
}
export function Badge({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', className ?? 'bg-zinc-100 text-zinc-700 ring-zinc-200')}>{children}</span>;
}

const inputCls = 'block rounded-lg border-0 bg-zinc-50 px-3 py-2 text-sm text-zinc-900 ring-1 ring-inset ring-zinc-300 placeholder:text-zinc-400 focus:ring-2 focus:ring-brand-600 disabled:bg-zinc-50';
// full width unless the caller sets a width (two w- classes would fight, and the later one in Tailwind's CSS wins)
const width = (c?: string) => (/(^|\s)w-/.test(c ?? '') ? '' : 'w-full');
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(inputCls, width(p.className), 'h-10', p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(inputCls, width(p.className), p.className)} />;
export const Select = ({ children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(inputCls, width(p.className), 'h-10 pr-8', p.className)}>{children}</select>;

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1 block text-sm font-medium text-zinc-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex items-start gap-3 py-1 cursor-pointer">
      <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
        className={cx('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-brand-600' : 'bg-zinc-300')}>
        <span className={cx('absolute top-0.5 size-4 rounded-full bg-white shadow transition-all', checked ? 'left-4.5' : 'left-0.5')} />
      </button>
      <span><span className="block text-sm font-medium text-zinc-800">{label}</span>{hint && <span className="block text-xs text-zinc-500">{hint}</span>}</span>
    </label>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose}
      className={cx('m-auto w-[calc(100%-2rem)] rounded-xl p-0 ring-1 ring-zinc-300 backdrop:bg-black/60', wide ? 'max-w-2xl' : 'max-w-md')}>
      {open && (
        <div>
          <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-3">
            <h2 className="font-semibold">{title}</h2>
            <button className="rounded p-1 text-zinc-500 hover:bg-zinc-100" onClick={onClose} aria-label="Close"><X className="size-4" /></button>
          </header>
          <div className="px-5 py-4 max-h-[70vh] overflow-auto">{children}</div>
          {footer && <footer className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3 rounded-b-xl">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
      {icon && <div className="mb-3 text-zinc-400">{icon}</div>}
      <p className="font-medium text-zinc-800">{title}</p>
      {children && <div className="mt-1 max-w-sm text-sm text-zinc-500">{children}</div>}
    </div>
  );
}

export const Spinner = ({ label = 'Loading…' }: { label?: string }) => (
  <div className="flex items-center justify-center gap-2 py-12 text-sm text-zinc-500" role="status"><Loader2 className="size-4 animate-spin" />{label}</div>
);

export function ErrorState({ error, onRetry }: { error: Error; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl bg-red-50 px-6 py-8 text-center ring-1 ring-red-100" role="alert">
      <AlertTriangle className="size-6 text-red-600" />
      <p className="text-sm text-red-800">{error.message}</p>
      {onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'amber' | 'sky' | 'emerald' | 'red' | 'violet' }) {
  const dot = { amber: 'bg-amber-400', sky: 'bg-sky-400', emerald: 'bg-emerald-500', red: 'bg-red-500', violet: 'bg-violet-500' };
  return (
    <div className="bg-white p-4">
      <div className="flex items-center gap-2 text-sm text-zinc-500">
        {tone && <span className={cx('size-2 rounded-full', dot[tone])} />}{label}
      </div>
      <div className="mt-1 text-[1.75rem] leading-tight font-bold tabular text-zinc-900">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[1.75rem] leading-tight font-bold text-zinc-900">{title}</h1>
        {sub && <p className="mt-0.5 text-sm text-zinc-500">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div role="tablist" className="inline-flex flex-wrap gap-1 rounded-lg bg-zinc-100 p-1">
      {items.map((i) => (
        <button key={i.value} role="tab" aria-selected={value === i.value} onClick={() => onChange(i.value)}
          className={cx('rounded-md px-3 py-1.5 text-sm font-medium transition-colors', value === i.value ? 'bg-zinc-300 text-zinc-900' : 'text-zinc-600 hover:text-zinc-900')}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

export function ConnectionPill({ syncedAt }: { syncedAt?: number | null }) {
  const c = useConnection();
  return c.live ? (
    <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700"><Wifi className="size-3.5" />Live</span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs text-amber-700" title="Not connected to the server. Showing the last synced data.">
      <WifiOff className="size-3.5" />Offline{syncedAt ? ` · last synced ${new Date(syncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
    </span>
  );
}

export function Toaster() {
  const toasts = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4 no-print" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('pointer-events-auto flex max-w-md items-start gap-2 rounded-lg px-4 py-3 text-sm shadow-lg ring-1',
          t.kind === 'error' ? 'bg-red-50 text-red-800 ring-red-200' : 'bg-zinc-100 text-zinc-900 ring-zinc-300')}>
          {t.kind === 'error' ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : t.kind === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" /> : <Info className="mt-0.5 size-4 shrink-0" />}
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}

export function Logo({ src, name, size = 'md' }: { src?: string | null; name: string; size?: 'sm' | 'md' | 'lg' }) {
  const s = { sm: 'size-8 text-sm', md: 'size-10 text-base', lg: 'size-14 text-xl' }[size];
  return src ? <img src={src} alt="" className={cx(s, 'rounded-lg object-cover ring-1 ring-zinc-200')} />
    : <div className={cx(s, 'flex items-center justify-center rounded-lg bg-zinc-100 font-bold text-brand-700 ring-1 ring-zinc-300')} aria-hidden>{name.slice(0, 1).toUpperCase()}</div>;
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
          {head.map((h, i) => <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">{h}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-zinc-200">{children}</tbody>
      </table>
      {empty}
    </div>
  );
}
