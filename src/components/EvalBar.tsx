import { formatEval, winPercent } from '../lib/metrics.ts';

interface Props {
  whiteCp: number;
  whiteMate: number | null;
  orientation: 'white' | 'black';
  loading?: boolean;
  /** Horizontal bar (used above the board on very narrow screens). */
  horizontal?: boolean;
}

/** Animated evaluation bar (White share = White win%). Shows M# for mates. */
export function EvalBar({ whiteCp, whiteMate, orientation, loading, horizontal }: Props) {
  let whiteShare: number;
  if (whiteMate !== null) whiteShare = whiteMate > 0 || (whiteMate === 0 && whiteCp > 0) ? 100 : 0;
  else whiteShare = winPercent(whiteCp);
  // Keep a sliver visible for both sides unless it's mate.
  if (whiteMate === null) whiteShare = Math.min(97, Math.max(3, whiteShare));
  // Magnitude only (the fill colour shows who is better), as on Chess.com — keeps it narrow.
  const label = formatEval(whiteCp, whiteMate).replace(/^[+-]/, '');
  const whiteAhead = whiteMate !== null ? whiteShare >= 50 : whiteCp >= 0;
  const flipped = orientation === 'black';

  if (horizontal) {
    return (
      <div className="relative h-4 w-full overflow-hidden rounded bg-[#403d39]" aria-label={`Evaluation ${label}`}>
        <div
          className="eval-fill absolute top-0 h-full bg-[#f1f1f1]"
          style={{ width: `${whiteShare}%`, [flipped ? 'right' : 'left']: 0 }}
        />
        <span
          className={`absolute top-1/2 -translate-y-1/2 text-[10px] font-bold ${whiteAhead ? 'text-[#403d39]' : 'text-slate-100'}`}
          style={whiteAhead !== flipped ? { left: 4 } : { right: 4 }}
        >
          {loading ? '…' : label}
        </span>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full overflow-hidden rounded-md bg-[#403d39]" aria-label={`Evaluation ${label}`}>
      <div className="eval-fill absolute left-0 w-full bg-[#f1f1f1]" style={{ height: `${whiteShare}%`, [flipped ? 'top' : 'bottom']: 0 }} />
      <span
        className={`absolute left-1/2 -translate-x-1/2 text-[8px] leading-none font-bold tracking-tighter whitespace-nowrap sm:text-[10px] ${whiteAhead ? 'text-[#403d39]' : 'text-slate-100'}`}
        style={whiteAhead !== flipped ? { bottom: 4 } : { top: 4 }}
      >
        {loading ? '…' : label}
      </span>
    </div>
  );
}
