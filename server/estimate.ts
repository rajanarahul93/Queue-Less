// Deterministic waiting-time model. Pure: no DB, no clock — everything comes in as input.
//
// Model: list scheduling. Each open counter that serves the service becomes free
// at `now + remaining(current token)`. People ahead are assigned, in queue order,
// to whichever counter frees up first; each takes `avgMs`. Booked appointments whose
// slot starts before a counter frees up are placed first (they are seated at slot
// time). Starts that fall inside a break are pushed to the break end. Your
// estimated start is the earliest free counter after everyone ahead is placed.

export interface EstimateInput {
  now: number;
  ahead: number;                 // waiting tokens ahead of you, same service
  avgMs: number;                 // expected service duration
  openCounters: number;          // open counters serving this service
  inServiceElapsedMs: number[];  // elapsed time of tokens currently called/serving at those counters
  appointmentSlots?: number[];   // epoch ms of booked (not yet arrived) appointments, this service
  breaks?: { start: number; end: number }[];
  closeAt?: number | null;
}

export interface Estimate {
  waitMs: number | null;
  startAt: number | null;
  beyondClose: boolean;
  reason?: 'no_counter_open';
}

export const MIN_REMAINING_FRACTION = 0.15; // an overrunning consult still needs "a bit more"

export function estimateWait(i: EstimateInput): Estimate {
  if (i.openCounters <= 0) return { waitMs: null, startAt: null, beyondClose: false, reason: 'no_counter_open' };
  const avg = Math.max(60_000, i.avgMs);
  const skipBreaks = (t: number) => {
    for (const b of i.breaks ?? []) if (t >= b.start && t < b.end) t = b.end;
    return t;
  };

  const free: number[] = [];
  for (let c = 0; c < i.openCounters; c++) {
    const elapsed = i.inServiceElapsedMs[c];
    const remaining = elapsed === undefined ? 0 : Math.max(avg - elapsed, avg * MIN_REMAINING_FRACTION);
    free.push(skipBreaks(i.now + remaining));
  }
  const appts = [...(i.appointmentSlots ?? [])].filter((t) => t >= i.now - 15 * 60_000).sort((a, b) => a - b);

  let placed = 0;
  // Safety bound: every iteration places one person (queue or appointment).
  for (let guard = 0; guard < 10_000; guard++) {
    const k = free.indexOf(Math.min(...free));
    const t = free[k];
    if (appts.length && appts[0] <= t) {
      appts.shift();
    } else if (placed < i.ahead) {
      placed++;
    } else {
      const startAt = t;
      return { waitMs: Math.max(0, startAt - i.now), startAt, beyondClose: i.closeAt != null && startAt > i.closeAt };
    }
    free[k] = skipBreaks(t + avg);
  }
  return { waitMs: null, startAt: null, beyondClose: true };
}

/**
 * Blend configured duration with history (Bayesian shrinkage): with few samples the
 * configured value dominates; with many, history dominates. PRIOR_WEIGHT = samples
 * worth of trust in the configured value.
 */
export const PRIOR_WEIGHT = 5;
export function blendedAvgMs(configuredMin: number, historyMs: number[]): number {
  const prior = configuredMin * 60_000;
  const n = historyMs.length;
  if (!n) return prior;
  const sorted = [...historyMs].sort((a, b) => a - b);
  const median = sorted[Math.floor(n / 2)];
  // Use the trimmed mean (drop values > 3x median) so one forgotten "complete" doesn't skew it.
  const kept = sorted.filter((x) => x <= median * 3);
  const mean = kept.reduce((s, x) => s + x, 0) / kept.length;
  return (PRIOR_WEIGHT * prior + kept.length * mean) / (PRIOR_WEIGHT + kept.length);
}
