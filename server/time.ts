// Business-local time helpers. All stored timestamps are epoch ms; dates/times
// that humans configure ('2026-01-31', '09:30') are in the business timezone.

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    fmtCache.set(tz, f);
  }
  return f;
}

export function localParts(epoch: number, tz: string) {
  const p = Object.fromEntries(fmt(tz).formatToParts(epoch).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const hhmm = `${p.hour}:${p.minute}`;
  return {
    date,
    hhmm,
    hour: Number(p.hour),
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday: new Date(`${date}T00:00:00Z`).getUTCDay(),
    utcMs: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second),
  };
}

export const localDate = (epoch: number, tz: string) => localParts(epoch, tz).date;

/** Epoch ms for a business-local wall-clock time. */
export function zonedToEpoch(date: string, hhmm: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, h, mi);
  let guess = wall - (localParts(wall, tz).utcMs - wall);
  guess = wall - (localParts(guess, tz).utcMs - guess); // second pass settles DST edges
  return guess;
}

export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const fromMinutes = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

export function addDays(date: string, days: number) {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + days);
  return t.toISOString().slice(0, 10);
}
