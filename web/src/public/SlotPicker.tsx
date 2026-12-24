import { addDays, fmtDate, useApi } from '../lib';
import { Spinner, cx } from '../ui';

/** Date chips + slot grid. `slotsUrl(date)` returns the endpoint for that day. */
export function SlotPicker({ today, days, date, setDate, slot, setSlot, slotsUrl }: {
  today: string; days: number; date: string; setDate: (d: string) => void; slot: string | null; setSlot: (s: string) => void;
  slotsUrl: (date: string) => string | null;
}) {
  const slots = useApi<{ slot: string; remaining: number; capacity: number }[]>(slotsUrl(date), { live: true });
  const dates = Array.from({ length: days + 1 }, (_, i) => addDays(today, i));
  return (
    <div>
      <div className="-mx-1 mb-3 flex gap-1.5 overflow-x-auto p-1">
        {dates.map((d) => (
          <button key={d} type="button" onClick={() => setDate(d)}
            className={cx('shrink-0 rounded-lg px-3 py-2 text-sm ring-1', d === date ? 'bg-brand-50 text-zinc-950 ring-2 ring-brand-700' : 'bg-white ring-zinc-200 hover:ring-zinc-400')}>
            {d === today ? 'Today' : fmtDate(d)}
          </button>
        ))}
      </div>
      {slots.loading && !slots.data ? <Spinner label="Loading times…" /> : !slots.data?.length ? (
        <p className="rounded-lg bg-zinc-100 p-4 text-center text-sm text-zinc-600">No times available on this day.</p>
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {slots.data.map((s) => (
            <button key={s.slot} type="button" disabled={s.remaining <= 0} onClick={() => setSlot(s.slot)}
              aria-pressed={slot === s.slot}
              className={cx('rounded-lg py-2 text-sm tabular ring-1 disabled:cursor-not-allowed disabled:bg-zinc-100 disabled:text-zinc-400 disabled:line-through disabled:ring-zinc-100',
                slot === s.slot ? 'bg-brand-50 text-zinc-950 ring-2 ring-brand-700' : 'bg-white ring-zinc-200 hover:ring-zinc-400')}>
              {s.slot}
              {s.capacity > 1 && s.remaining > 0 && <span className="block text-[10px] opacity-70">{s.remaining} left</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
