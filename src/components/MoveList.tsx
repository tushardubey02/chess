import { useEffect, useRef } from 'react';
import type { MoveAnalysis } from '../types.ts';
import type { ParsedMove } from '../lib/pgn.ts';
import { ClassIcon } from './ClassBadge.tsx';

interface Props {
  moves: (MoveAnalysis | (ParsedMove & { ply: number; moveNumber: number; classification?: undefined }))[];
  ply: number;
  onSelect: (ply: number) => void;
  maxHeight?: string;
}

/** Two-column move list with classification icons; auto-scrolls the active move into view. */
export function MoveList({ moves, ply, onSelect, maxHeight = '22rem' }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const el = activeRef.current;
    const c = containerRef.current;
    if (!el || !c) return;
    const top = el.offsetTop - c.offsetTop;
    if (top < c.scrollTop || top + el.offsetHeight > c.scrollTop + c.clientHeight) {
      c.scrollTo({ top: top - c.clientHeight / 2, behavior: 'smooth' });
    }
  }, [ply]);

  const rows: { num: number; white?: (typeof moves)[number]; black?: (typeof moves)[number] }[] = [];
  for (const m of moves) {
    const isWhite = m.color === 'w';
    const last = rows[rows.length - 1];
    if (isWhite || !last || last.num !== m.moveNumber) {
      rows.push({ num: m.moveNumber, [isWhite ? 'white' : 'black']: m });
    } else {
      last.black = m;
    }
  }

  const cell = (m?: (typeof moves)[number]) => {
    if (!m) return <span className="px-2 text-slate-600">{'…'}</span>;
    const active = m.ply === ply;
    return (
      <button
        ref={active ? activeRef : undefined}
        onClick={() => onSelect(m.ply)}
        className={`flex min-h-9 w-full items-center gap-1.5 rounded-md px-2 py-1 text-left font-semibold transition-colors ${
          active ? 'bg-ink-600 text-white' : 'text-slate-300 hover:bg-ink-700'
        }`}
      >
        {m.classification ? <ClassIcon cls={m.classification} size={16} /> : <span className="w-4" />}
        <span className="truncate">{m.san}</span>
      </button>
    );
  };

  return (
    <div ref={containerRef} className="scrollbar-thin overflow-y-auto text-sm" style={{ maxHeight }}>
      <table className="w-full table-fixed border-collapse">
        <colgroup>
          <col className="w-10" />
          <col />
          <col />
        </colgroup>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={i % 2 ? 'bg-ink-850/40' : ''}>
              <td className="py-0.5 pl-2 text-xs font-medium text-slate-500">{r.num}.</td>
              <td className="py-0.5 pr-1">{cell(r.white)}</td>
              <td className="py-0.5 pr-1">{r.white || r.black ? cell(r.black) : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
