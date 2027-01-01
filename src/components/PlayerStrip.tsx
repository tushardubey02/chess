import { Clock } from 'lucide-react';
import { capturedPieces, PIECE_UNICODE } from '../lib/chessUtils.ts';

interface Props {
  name: string;
  rating?: number;
  color: 'w' | 'b';
  fen: string;
  accuracy?: number | null;
  clock?: number;
  active?: boolean;
  title?: string;
}

export function formatClock(sec?: number): string {
  if (sec === undefined) return '';
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const secStr = s < 20 ? r.toFixed(1).padStart(4, '0') : Math.floor(r).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m.toString().padStart(2, '0')}:${secStr}` : `${m}:${secStr}`;
}

/** Player header: name, rating, accuracy badge, captured material and clock. */
export function PlayerStrip({ name, rating, color, fen, accuracy, clock, active, title }: Props) {
  const { byWhite, byBlack, diff } = capturedPieces(fen);
  const captured = color === 'w' ? byWhite : byBlack;
  const adv = color === 'w' ? diff : -diff;
  return (
    <div className="flex w-full min-w-0 items-center gap-2 py-1">
      <div
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-base ${color === 'w' ? 'bg-[#f1f1f1] text-[#403d39]' : 'bg-[#403d39] text-[#f1f1f1]'}`}
      >
        ♚
      </div>
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <div className="flex min-w-0 items-center gap-1.5">
          {title && <span className="rounded bg-[#a32a2a] px-1 text-[10px] font-bold text-white">{title}</span>}
          <span className="truncate text-sm font-semibold text-slate-100">{name}</span>
          {rating ? <span className="shrink-0 text-xs text-slate-400">({rating})</span> : null}
        </div>
        <div className="flex h-4 min-w-0 items-center gap-1 overflow-hidden text-[13px] leading-none text-slate-400">
          <span className="truncate tracking-[-0.15em]">{captured.map((p) => PIECE_UNICODE[p]).join('')}</span>
          {adv > 0 && <span className="shrink-0 text-xs font-semibold text-slate-300">+{adv}</span>}
        </div>
      </div>
      {accuracy !== undefined && accuracy !== null && (
        <span
          className={`shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${color === 'w' ? 'bg-[#f1f1f1] text-[#262421]' : 'bg-[#403d39] text-white ring-1 ring-ink-500'}`}
          title="Accuracy"
        >
          {accuracy.toFixed(1)}
        </span>
      )}
      {clock !== undefined && (
        <span
          className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 font-mono text-xs font-semibold tabular-nums sm:text-sm ${
            active ? 'bg-[#f1f1f1] text-[#262421]' : 'bg-ink-700 text-slate-300'
          }`}
        >
          <Clock size={12} />
          {formatClock(clock)}
        </span>
      )}
    </div>
  );
}
