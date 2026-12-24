// Line illustrations in one style: 1.5px strokes in the current text colour, one marigold detail.
// Drawn after the two things every Indian clinic has: the paper token slip and the LED "Token No." board.
import type { ReactNode } from 'react';

const accent = 'var(--color-brand-700)';
const Svg = ({ children, w = 96, h = 72 }: { children: ReactNode; w?: number; h?: number }) => (
  <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

/** A blank token slip with a torn top edge: nothing issued yet. */
export const SlipArt = () => (
  <Svg>
    <path d="M30 14 l4 -3 4 3 4 -3 4 3 4 -3 4 3 4 -3 4 3 4 -3 V62 H30 Z" />
    <path d="M36 24 H60" opacity={0.6} />
    <rect x="38" y="31" width="20" height="9" rx="2" stroke={accent} />
    <path d="M36 48 H60 M36 54 H52" opacity={0.6} />
    <path d="M22 62 H74" opacity={0.4} />
  </Svg>
);

/** A calendar page with one marigold slot. */
export const CalendarArt = () => (
  <Svg>
    <rect x="24" y="14" width="48" height="48" rx="5" />
    <path d="M24 26 H72 M35 9 V18 M61 9 V18" />
    {[0, 1, 2, 3].map((c) => [0, 1, 2].map((r) => (
      <rect key={`${c}${r}`} x={30 + c * 10} y={32 + r * 9} width="6" height="5" rx="1" opacity={0.45} />
    )))}
    <rect x="50" y="41" width="6" height="5" rx="1" stroke={accent} fill={accent} fillOpacity={0.25} />
  </Svg>
);

/** An unlit LED token board: no counters or services yet. */
export const BoardArt = () => (
  <Svg>
    <rect x="14" y="18" width="68" height="36" rx="5" />
    <path d="M22 27 H40" opacity={0.6} />
    {[0, 1, 2, 3].map((i) => <rect key={i} x={24 + i * 13} y="34" width="9" height="13" rx="1.5" opacity={0.4} strokeDasharray="2 2" />)}
    <circle cx="74" cy="27" r="2" stroke={accent} fill={accent} />
    <path d="M30 54 V62 M66 54 V62" opacity={0.5} />
  </Svg>
);

/** Empty bar chart on a baseline: no activity in the period. */
export const ChartArt = () => (
  <Svg>
    <path d="M18 60 H78" />
    <rect x="26" y="44" width="9" height="16" rx="1.5" opacity={0.45} strokeDasharray="2 2" />
    <rect x="43" y="32" width="9" height="28" rx="1.5" opacity={0.45} strokeDasharray="2 2" />
    <rect x="60" y="22" width="9" height="38" rx="1.5" stroke={accent} strokeDasharray="2 2" />
  </Svg>
);

/** A slip under a magnifier: no clinic matched the search. */
export const SearchArt = () => (
  <Svg>
    <path d="M24 16 l3 -2 3 2 3 -2 3 2 3 -2 3 2 3 -2 3 2 V56 H24 Z" />
    <path d="M30 26 H44 M30 33 H40" opacity={0.6} />
    <circle cx="56" cy="44" r="11" stroke={accent} />
    <path d="M64 52 L74 62" stroke={accent} />
  </Svg>
);

/**
 * The patient's place in line: a dot for each person ahead, then their own marigold slip.
 * Keyed on `ahead`, so each time someone is served the line visibly steps forward.
 */
export function QueueLine({ ahead }: { ahead: number }) {
  const shown = Math.min(ahead, 7);
  return (
    <div className="flex items-center gap-2 overflow-hidden" role="img" aria-label={ahead === 0 ? 'You are next' : `${ahead} ahead of you`}>
      <span className="shrink-0 text-xs text-zinc-500">Counter</span>
      <div key={ahead} className="queue-step flex min-w-0 flex-1 items-center gap-1.5 border-l-2 border-zinc-400 pl-2">
        {ahead > shown && <span className="mr-1 text-xs text-zinc-500 tabular">+{ahead - shown}</span>}
        {Array.from({ length: shown }, (_, i) => <span key={i} className="size-2.5 shrink-0 rounded-full bg-zinc-400" />)}
        <span className="ml-1 shrink-0 rounded bg-brand-700 px-1.5 py-0.5 text-[0.7rem] font-bold text-zinc-50">You</span>
      </div>
    </div>
  );
}
