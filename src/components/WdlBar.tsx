/** Win / draw / loss stacked bar with an accessible label. */
export function WdlBar({ wins, draws, losses, className = '' }: { wins: number; draws: number; losses: number; className?: string }) {
  const n = wins + draws + losses || 1;
  const w = (wins / n) * 100;
  const d = (draws / n) * 100;
  const l = (losses / n) * 100;
  return (
    <div
      className={`flex h-2.5 w-full overflow-hidden rounded-full bg-ink-700 ${className}`}
      role="img"
      aria-label={`${Math.round(w)}% wins, ${Math.round(d)}% draws, ${Math.round(l)}% losses`}
      title={`W ${wins} · D ${draws} · L ${losses}`}
    >
      <div className="h-full bg-emerald-500" style={{ width: `${w}%` }} />
      <div className="h-full bg-slate-400" style={{ width: `${d}%` }} />
      <div className="h-full bg-red-500" style={{ width: `${l}%` }} />
    </div>
  );
}

export function WdlText({ wins, draws, losses }: { wins: number; draws: number; losses: number }) {
  const n = wins + draws + losses || 1;
  const pct = (x: number) => Math.round((x / n) * 100);
  return (
    <span className="text-xs tabular-nums text-slate-400">
      <span className="text-emerald-400">{pct(wins)}%</span> / <span className="text-slate-300">{pct(draws)}%</span> / <span className="text-red-400">{pct(losses)}%</span>
    </span>
  );
}
