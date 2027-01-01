import { Crown, Flag, Swords } from 'lucide-react';
import { CLASSIFICATION_ORDER } from '../../lib/metrics.ts';
import type { GameAnalysis, Phase } from '../../types.ts';
import { ClassIcon, CLASS_META } from '../ClassBadge.tsx';

const PHASE_META: Record<Phase, { label: string; icon: typeof Crown }> = {
  opening: { label: 'Opening', icon: Swords },
  middlegame: { label: 'Middlegame', icon: Crown },
  endgame: { label: 'Endgame', icon: Flag },
};

function phaseTone(acc: number | null): string {
  if (acc === null) return 'text-slate-600';
  if (acc >= 90) return 'text-cls-best';
  if (acc >= 80) return 'text-cls-excellent';
  if (acc >= 70) return 'text-cls-inaccuracy';
  if (acc >= 60) return 'text-cls-mistake';
  return 'text-cls-blunder';
}

/** Chess.com-style summary: accuracy, estimated game rating, phase breakdown and counts. */
export function SummaryCard({ analysis, onJumpTo }: { analysis: GameAnalysis; onJumpTo?: (cls: string, color: 'w' | 'b') => void }) {
  const { white, black, meta } = analysis;
  const shown = CLASSIFICATION_ORDER.filter((c) => c !== 'book' || white.counts.book + black.counts.book > 0);
  return (
    <section className="card p-3 sm:p-4">
      <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2 text-center">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{meta.white.username}</div>
          <div className="mx-auto mt-1 w-fit rounded-lg bg-[#f1f1f1] px-3 py-1.5 text-xl font-extrabold text-[#262421] tabular-nums sm:text-2xl">{white.accuracy.toFixed(1)}</div>
        </div>
        <div className="pb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Accuracy</div>
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-slate-200">{meta.black.username}</div>
          <div className="mx-auto mt-1 w-fit rounded-lg bg-[#403d39] px-3 py-1.5 text-xl font-extrabold text-white ring-1 ring-ink-500 tabular-nums sm:text-2xl">{black.accuracy.toFixed(1)}</div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-t border-ink-700 pt-3 text-center">
        <div className="text-lg font-bold text-slate-100 tabular-nums">{white.estimatedRating}</div>
        <div className="text-[11px] leading-tight font-semibold text-slate-500 uppercase" title="Estimated from accuracy, phase performance and error rate, nudged toward the player's rating">
          Estimated
          <br />
          Game Rating
        </div>
        <div className="text-lg font-bold text-slate-100 tabular-nums">{black.estimatedRating}</div>
      </div>

      <div className="mt-3 flex flex-col gap-1.5 border-t border-ink-700 pt-3">
        {(Object.keys(PHASE_META) as Phase[]).map((ph) => {
          const Icon = PHASE_META[ph].icon;
          const w = white.phaseAccuracy[ph];
          const b = black.phaseAccuracy[ph];
          return (
            <div key={ph} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
              <span className={`text-center font-bold tabular-nums ${phaseTone(w)}`}>{w === null ? '—' : w.toFixed(0)}</span>
              <span className="flex w-28 items-center justify-center gap-1.5 text-xs font-semibold text-slate-400">
                <Icon size={13} /> {PHASE_META[ph].label}
              </span>
              <span className={`text-center font-bold tabular-nums ${phaseTone(b)}`}>{b === null ? '—' : b.toFixed(0)}</span>
            </div>
          );
        })}
      </div>

      <div className="mt-3 flex flex-col border-t border-ink-700 pt-2">
        {shown.map((c) => (
          <div key={c} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 py-0.5 text-sm">
            <button
              className="rounded py-0.5 text-center font-bold tabular-nums hover:bg-ink-700 disabled:hover:bg-transparent"
              style={{ color: white.counts[c] ? CLASS_META[c].color : '#475569' }}
              disabled={!white.counts[c] || !onJumpTo}
              onClick={() => onJumpTo?.(c, 'w')}
            >
              {white.counts[c]}
            </button>
            <span className="flex w-28 items-center gap-2 text-xs font-semibold text-slate-300">
              <ClassIcon cls={c} size={18} />
              {CLASS_META[c].label}
            </span>
            <button
              className="rounded py-0.5 text-center font-bold tabular-nums hover:bg-ink-700 disabled:hover:bg-transparent"
              style={{ color: black.counts[c] ? CLASS_META[c].color : '#475569' }}
              disabled={!black.counts[c] || !onJumpTo}
              onClick={() => onJumpTo?.(c, 'b')}
            >
              {black.counts[c]}
            </button>
          </div>
        ))}
      </div>
      <p className="mt-2 text-center text-[11px] text-slate-500">
        Stockfish 19 lite · depth {analysis.depth} · MultiPV 2{analysis.opening ? ` · ${analysis.opening.eco} ${analysis.opening.name}` : ''}
      </p>
    </section>
  );
}
