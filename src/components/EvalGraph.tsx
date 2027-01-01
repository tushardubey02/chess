import { useMemo } from 'react';
import { Area, AreaChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { advantageFromCp, formatEval } from '../lib/metrics.ts';
import type { Classification, PositionEval } from '../types.ts';

export interface GraphMove {
  ply: number;
  moveNumber: number;
  color: 'w' | 'b';
  san: string;
  classification?: Classification;
}
import { CLASS_META } from './ClassBadge.tsx';

interface Props {
  positions: (PositionEval | undefined)[];
  moves: GraphMove[];
  ply: number;
  onSelect: (ply: number) => void;
  height?: number;
}

interface Point {
  ply: number;
  adv: number | null;
  label: string;
  san: string;
}

/** Interactive advantage graph. Click/tap any point to jump to that move. */
export function EvalGraph({ positions, moves, ply, onSelect, height = 110 }: Props) {
  const data: Point[] = useMemo(
    () =>
      positions.map((p, i) => ({
        ply: i,
        adv: p ? advantageFromCp(p.whiteCp) : null,
        label: p ? formatEval(p.whiteCp, p.whiteMate) : '…',
        san: i === 0 ? 'Start' : `${moves[i - 1]?.moveNumber ?? ''}${moves[i - 1]?.color === 'w' ? '.' : '...'}${moves[i - 1]?.san ?? ''}`,
      })),
    [positions, moves],
  );

  const markers = useMemo(
    () =>
      moves
        .filter((m) => !!m.classification && ['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(m.classification))
        .map((m) => ({ ply: m.ply, cls: m.classification as Classification, adv: data[m.ply]?.adv ?? 0 })),
    [moves, data],
  );

  const handleClick = (state: unknown) => {
    const s = state as { activeTooltipIndex?: number | string | null; activeLabel?: number | string } | null;
    const idx = s?.activeTooltipIndex ?? s?.activeLabel;
    if (idx === undefined || idx === null) return;
    const n = Number(idx);
    if (Number.isFinite(n)) onSelect(Math.max(0, Math.min(positions.length - 1, n)));
  };

  return (
    <div className="w-full overflow-hidden rounded-lg bg-[#2b2926]" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 0, right: 0, bottom: 0, left: 0 }} onClick={handleClick} style={{ cursor: 'pointer' }}>
          <XAxis dataKey="ply" hide type="number" domain={[0, Math.max(1, positions.length - 1)]} />
          <YAxis hide domain={[-1, 1]} />
          <ReferenceLine y={0} stroke="#6b6865" strokeWidth={1} />
          <Tooltip
            cursor={{ stroke: '#94a3b8', strokeWidth: 1 }}
            isAnimationActive={false}
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const p = payload[0].payload as Point;
              return (
                <div className="rounded-md bg-ink-950/95 px-2 py-1 text-xs font-semibold text-slate-100 shadow-lg ring-1 ring-ink-600">
                  {p.san} <span className="ml-1 text-slate-400">{p.label}</span>
                </div>
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="adv"
            baseValue={-1}
            stroke="#d4d4d4"
            strokeWidth={1}
            fill="#f1f1f1"
            fillOpacity={0.95}
            isAnimationActive={false}
            connectNulls={false}
            activeDot={{ r: 4, fill: '#81b64c', stroke: '#fff' }}
          />
          {markers.map((m) => (
            <ReferenceDot key={m.ply} x={m.ply} y={m.adv} r={3.5} fill={CLASS_META[m.cls].color} stroke="#1a1a1a" strokeWidth={1} />
          ))}
          <ReferenceLine x={ply} stroke="#81b64c" strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
