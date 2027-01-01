import { Chess } from 'chess.js';
import { ChevronFirst, ChevronLeft, Cpu, FlipVertical2, Loader2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ARROW_COLORS, Board, type BoardArrow } from '../../components/Board.tsx';
import { WdlBar, WdlText } from '../../components/WdlBar.tsx';
import { uciToMove } from '../../lib/chessUtils.ts';
import { formatEval } from '../../lib/metrics.ts';
import { bookContinuations, lookupPosition } from '../../lib/openingBook.ts';
import { formatLine, nodeAt, sortedChildren, type TreeNode } from '../../lib/openingTree.ts';
import { evaluatePosition } from '../../lib/tryMove.ts';
import type { Color, PositionEval } from '../../types.ts';

function replayPath(path: string[]) {
  const chess = new Chess();
  const fens = [chess.fen()];
  const ucis: string[] = [];
  const valid: string[] = [];
  for (const s of path) {
    try {
      const m = chess.move(s);
      valid.push(m.san);
      ucis.push(m.from + m.to + (m.promotion ?? ''));
      fens.push(chess.fen());
    } catch {
      break;
    }
  }
  return { fens, ucis, valid };
}

export function ExplorerPanel({ tree, color, path, onPath }: { tree: TreeNode; color: Color; path: string[]; onPath: (p: string[]) => void }) {
  const [flipped, setFlipped] = useState(false);
  const { fens, ucis, valid } = useMemo(() => replayPath(path), [path]);
  const fen = fens[fens.length - 1];
  const node = nodeAt(tree, valid);
  const children = sortedChildren(node);
  const bookMoves = bookContinuations(valid).filter((s) => !node?.children.has(s));

  // Name of the deepest book position along the path.
  const opening = useMemo(() => {
    for (let i = fens.length - 1; i >= 1; i--) {
      const info = lookupPosition(fens[i]);
      if (info) return info;
    }
    return null;
  }, [fens]);

  const [engine, setEngine] = useState<{ fen: string; ev: PositionEval } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      evaluatePosition(fen, 14, 2, ctrl.signal)
        .then((ev) => {
          if (!ctrl.signal.aborted) setEngine({ fen, ev });
        })
        .catch(() => {
          /* aborted or engine unavailable */
        });
    }, 250);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [fen]);
  const ev = engine?.fen === fen ? engine.ev : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (e.key === 'ArrowLeft') onPath(valid.slice(0, -1));
      else if (e.key === 'ArrowRight' && children[0]) onPath([...valid, children[0].san]);
      else if (e.key === 'Home') onPath([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [valid, children, onPath]);

  const arrows: BoardArrow[] = [];
  for (const c of children.slice(0, 3)) {
    const m = uciToMove(c.uci);
    arrows.push({ from: m.from, to: m.to, color: ARROW_COLORS.line });
  }
  if (ev?.lines[0]) {
    const m = uciToMove(ev.lines[0].uci);
    if (!arrows.some((a) => a.from === m.from && a.to === m.to)) arrows.push({ from: m.from, to: m.to, color: ARROW_COLORS.best });
    else arrows.forEach((a) => a.from === m.from && a.to === m.to && (a.color = ARROW_COLORS.best));
  }

  const lastUci = ucis[ucis.length - 1];
  const orientation = (color === 'w') !== flipped ? 'white' : 'black';
  const yourTurn = (valid.length % 2 === 0) === (color === 'w');

  const onMove = (from: string, to: string, promotion?: string) => {
    try {
      const c = new Chess(fen);
      const m = c.move({ from, to, promotion });
      onPath([...valid, m.san]);
      return true;
    } catch {
      return false;
    }
  };

  return (
    <div className="review-grid">
      <div className="review-board-col">
        <div className="board-frame">
          <Board
            id="explorer-board"
            fen={fen}
            orientation={orientation}
            arrows={arrows}
            lastMove={lastUci ? uciToMove(lastUci) : null}
            movableColor={new Chess(fen).turn()}
            onMove={onMove}
            onSwipe={(d) => (d === 'prev' ? onPath(valid.slice(0, -1)) : children[0] && onPath([...valid, children[0].san]))}
          />
          <div className="mt-2 flex items-center gap-1">
            <button className="icon-btn" onClick={() => onPath([])} disabled={!valid.length} aria-label="Start position">
              <ChevronFirst size={20} />
            </button>
            <button className="icon-btn" onClick={() => onPath(valid.slice(0, -1))} disabled={!valid.length} aria-label="Back one move">
              <ChevronLeft size={20} />
            </button>
            <button className="icon-btn" onClick={() => setFlipped((f) => !f)} aria-label="Flip board">
              <FlipVertical2 size={18} />
            </button>
            <span className="ml-auto truncate text-xs text-slate-500">Tap a move or play one on the board</span>
          </div>
        </div>
      </div>

      <div className="review-panel">
        <section className="card p-3 sm:p-4">
          <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Position</div>
          <div className="mt-0.5 font-bold text-slate-100">{opening ? `${opening.eco} · ${opening.name}` : valid.length ? 'Out of book' : 'Starting position'}</div>
          <p className="mt-1 font-mono text-xs break-words text-slate-400">{valid.length ? formatLine(valid) : '—'}</p>
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-ink-900/70 p-2 text-sm">
            <Cpu size={16} className="shrink-0 text-cls-best" />
            {ev ? (
              <div className="min-w-0">
                <span className="font-mono font-bold text-slate-100">{formatEval(ev.whiteCp, ev.whiteMate)}</span>
                <span className="ml-2 text-slate-400">depth {ev.depth}</span>
                {ev.lines.map((l, i) => (
                  <div key={i} className="truncate font-mono text-xs text-slate-400">
                    {i + 1}. {formatLine(l.pvSan.slice(0, 6), valid.length)}
                  </div>
                ))}
                {ev.terminal && <div className="text-xs text-slate-400">Game over ({ev.terminal})</div>}
              </div>
            ) : (
              <span className="flex items-center gap-2 text-slate-400">
                <Loader2 size={14} className="animate-spin" /> Stockfish is thinking…
              </span>
            )}
          </div>
        </section>

        <section className="card p-0">
          <h2 className="flex items-center justify-between px-3 pt-3 text-sm font-bold text-slate-200 sm:px-4">
            {yourTurn ? 'Your moves here' : 'Opponents played'}
            <span className="text-xs font-normal text-slate-500">{node ? `${node.count} games` : 'no games'}</span>
          </h2>
          {children.length ? (
            <ul className="mt-2 divide-y divide-ink-700">
              {children.map((c) => (
                <li key={c.san}>
                  <button className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-ink-700/40 sm:px-4" onClick={() => onPath([...valid, c.san])}>
                    <span className="w-14 shrink-0 font-mono font-bold text-slate-100">{c.san}</span>
                    <span className="w-10 shrink-0 text-right text-sm text-slate-300 tabular-nums">{c.count}</span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <WdlBar wins={c.wins} draws={c.draws} losses={c.losses} />
                      <WdlText wins={c.wins} draws={c.draws} losses={c.losses} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 pt-2 pb-3 text-sm text-slate-500 sm:px-4">None of your loaded games reached this position.</p>
          )}
          {bookMoves.length > 0 && (
            <div className="border-t border-ink-700 px-3 py-2.5 sm:px-4">
              <div className="text-xs font-semibold text-slate-500">Other book moves</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {bookMoves.map((s) => (
                  <button key={s} className="rounded-md bg-ink-700 px-2.5 py-1.5 font-mono text-sm text-slate-200 hover:bg-ink-600" onClick={() => onPath([...valid, s])}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
