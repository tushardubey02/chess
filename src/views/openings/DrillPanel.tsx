import { Chess } from 'chess.js';
import { Check, Dumbbell, Lightbulb, Loader2, Play, RotateCcw, Trophy, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ARROW_COLORS, Board, type BoardArrow } from '../../components/Board.tsx';
import { ClassIcon, CLASS_META } from '../../components/ClassBadge.tsx';
import { uciToMove } from '../../lib/chessUtils.ts';
import { bookContinuations, lookupPosition } from '../../lib/openingBook.ts';
import { formatLine, nodeAt, sortedChildren, type OpeningStat, type TreeNode } from '../../lib/openingTree.ts';
import { playSound, soundForSan } from '../../lib/sound.ts';
import { evaluatePosition, gradeMove, type TriedMoveResult } from '../../lib/tryMove.ts';
import { useApp } from '../../state/AppContext.tsx';
import type { Color, PositionEval } from '../../types.ts';

const DRILL_DEPTH = 12;
/** Losses up to this Win% drop are accepted as sound opening moves. */
const ACCEPT_LOSS = 5;

type Status = 'opponent' | 'your-turn' | 'grading' | 'rejected' | 'done';

interface Feedback {
  accepted: boolean;
  result: TriedMoveResult;
  fenBefore: string;
  best: { uci: string; san: string } | null;
  usual: { uci: string; san: string } | null;
  matchedRepertoire: boolean;
}

interface DrillState {
  path: string[];
  ucis: string[];
  fens: string[];
  status: Status;
  feedback: Feedback | null;
  found: number;
  asked: number;
  firstTry: boolean;
  opponentNote: string | null;
}

function initialState(): DrillState {
  const start = new Chess().fen();
  return { path: [], ucis: [], fens: [start], status: 'opponent', feedback: null, found: 0, asked: 0, firstTry: true, opponentNote: null };
}

export function DrillPanel({
  tree,
  color,
  opening,
  openings,
  onPickOpening,
}: {
  tree: TreeNode;
  color: Color;
  opening: OpeningStat | null;
  openings: OpeningStat[];
  onPickOpening: (o: OpeningStat | null) => void;
}) {
  const { settings } = useApp();
  const [s, setS] = useState<DrillState>(initialState);
  const evalCache = useRef(new Map<string, PositionEval>());
  const abortRef = useRef<AbortController | null>(null);
  const line = opening?.line ?? [];
  const maxPlies = Math.min(24, Math.max(14, line.length + 6));
  const fen = s.fens[s.fens.length - 1];
  const orientation = color === 'w' ? 'white' : 'black';

  useEffect(() => () => abortRef.current?.abort(), []);

  const evalOf = useCallback(async (f: string, signal: AbortSignal) => {
    const hit = evalCache.current.get(f);
    if (hit) return hit;
    const ev = await evaluatePosition(f, DRILL_DEPTH, 2, signal);
    evalCache.current.set(f, ev);
    return ev;
  }, []);

  const onLine = (path: string[]) => line.length > path.length && path.every((m, i) => line[i] === m);

  /** The move the user usually plays here (from the chosen line, else their most common move). */
  const usualMove = (path: string[], f: string): { uci: string; san: string } | null => {
    let san: string | undefined;
    if (onLine(path)) san = line[path.length];
    if (!san) san = sortedChildren(nodeAt(tree, path))[0]?.san;
    if (!san) return null;
    try {
      const m = new Chess(f).move(san);
      return { san: m.san, uci: m.from + m.to + (m.promotion ?? '') };
    } catch {
      return null;
    }
  };

  const push = (st: DrillState, san: string, uci: string, fenAfter: string): Pick<DrillState, 'path' | 'ucis' | 'fens'> => ({
    path: [...st.path, san],
    ucis: [...st.ucis, uci],
    fens: [...st.fens, fenAfter],
  });

  const isOver = (f: string, plies: number) => plies >= maxPlies || new Chess(f).isGameOver();

  // Opponent's turn: reply with their most common move from your games, else book, else Stockfish.
  useEffect(() => {
    if (s.status !== 'opponent') return;
    const turn = new Chess(fen).turn();
    if (isOver(fen, s.path.length)) {
      setS((p) => ({ ...p, status: 'done' }));
      return;
    }
    if (turn === color) {
      setS((p) => ({ ...p, status: 'your-turn', firstTry: true }));
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const pathNow = s.path;
    (async () => {
      let san: string | undefined;
      let note: string;
      const node = nodeAt(tree, pathNow);
      const common = sortedChildren(node)[0];
      if (onLine(pathNow)) {
        san = line[pathNow.length];
        note = 'Main line of your repertoire';
      } else if (common) {
        san = common.san;
        note = `Your opponents' most common reply (${common.count} of ${node!.count} games)`;
      } else {
        const book = bookContinuations(pathNow);
        if (book.length) {
          san = book[0];
          note = 'Book move';
        } else {
          const ev = await evalOf(fen, ctrl.signal);
          san = ev.lines[0]?.san;
          note = 'Stockfish’s choice (no games reached this position)';
        }
      }
      await new Promise((r) => setTimeout(r, 450));
      if (ctrl.signal.aborted || !san) return;
      const c = new Chess(fen);
      const m = c.move(san);
      if (settings.sound) playSound(soundForSan(m.san));
      setS((p) => ({ ...p, ...push(p, m.san, m.from + m.to + (m.promotion ?? ''), c.fen()), status: 'opponent', opponentNote: note }));
    })().catch(() => {
      /* aborted */
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.status, fen]);

  const onMove = (from: string, to: string, promotion?: string): boolean => {
    if (s.status !== 'your-turn') return false;
    let san: string;
    try {
      san = new Chess(fen).move({ from, to, promotion }).san;
    } catch {
      return false;
    }
    const fenBefore = fen;
    const pathBefore = s.path;
    const usual = usualMove(pathBefore, fenBefore);
    const ctrl = new AbortController();
    abortRef.current?.abort();
    abortRef.current = ctrl;
    setS((p) => ({ ...p, status: 'grading', feedback: null }));
    (async () => {
      const before = await evalOf(fenBefore, ctrl.signal);
      const result = await gradeMove(fenBefore, { from, to, promotion }, before, DRILL_DEPTH, ctrl.signal);
      if (ctrl.signal.aborted) return;
      evalCache.current.set(result.fenAfter, result.after);
      const best = before.lines[0] ? { uci: before.lines[0].uci, san: before.lines[0].san } : null;
      const accepted = result.loss <= ACCEPT_LOSS;
      const fb: Feedback = { accepted, result, fenBefore, best, usual, matchedRepertoire: usual?.san === san };
      if (settings.sound) playSound(accepted ? soundForSan(san) : 'error');
      setS((p) => {
        const counted = p.firstTry ? { asked: p.asked + 1, found: p.found + (accepted ? 1 : 0) } : {};
        if (accepted) return { ...p, ...counted, ...push(p, result.san, result.uci, result.fenAfter), status: 'opponent', feedback: fb, firstTry: true };
        return { ...p, ...counted, status: 'rejected', feedback: fb, firstTry: false };
      });
    })().catch((e: unknown) => {
      if (!ctrl.signal.aborted) {
        console.error(e);
        setS((p) => ({ ...p, status: 'your-turn' }));
      }
    });
    return true;
  };

  const retry = () => setS((p) => ({ ...p, status: 'your-turn', feedback: null }));
  const playBest = () => {
    const fb = s.feedback;
    if (!fb?.best) return;
    const c = new Chess(fb.fenBefore);
    const m = c.move(uciToMove(fb.best.uci));
    setS((p) => ({ ...p, ...push(p, m.san, fb.best!.uci, c.fen()), status: 'opponent', feedback: null, firstTry: true }));
  };
  const restart = () => {
    abortRef.current?.abort();
    setS(initialState());
  };

  // Arrows: on a rejected move show the engine's best (green) and the user's usual move (yellow).
  const arrows: BoardArrow[] = [];
  const fb = s.feedback;
  if (fb && s.status === 'rejected') {
    if (fb.best) arrows.push({ ...uciToMove(fb.best.uci), color: ARROW_COLORS.best });
    if (fb.usual && fb.usual.uci !== fb.best?.uci) arrows.push({ ...uciToMove(fb.usual.uci), color: ARROW_COLORS.user });
  }

  const boardFen = s.status === 'rejected' && fb ? fb.fenBefore : fen;
  const last = s.status === 'rejected' && fb ? uciToMove(fb.result.uci) : s.ucis.length ? uciToMove(s.ucis[s.ucis.length - 1]) : null;
  const opName = (() => {
    for (let i = s.fens.length - 1; i >= 1; i--) {
      const info = lookupPosition(s.fens[i]);
      if (info) return `${info.eco} · ${info.name}`;
    }
    return null;
  })();

  return (
    <div className="review-grid">
      <div className="review-board-col">
        <div className="board-frame">
          <Board
            id="drill-board"
            fen={boardFen}
            orientation={orientation}
            arrows={arrows}
            lastMove={last}
            lastMoveColor={s.status === 'rejected' ? 'rgba(214, 64, 58, 0.5)' : undefined}
            movableColor={s.status === 'your-turn' ? color : null}
            onMove={onMove}
          />
        </div>
      </div>

      <div className="review-panel">
        <section className="card flex flex-col gap-3 p-3 sm:p-4">
          <div className="flex items-center gap-2">
            <Dumbbell size={18} className="text-accent" />
            <h2 className="min-w-0 flex-1 truncate font-bold text-slate-100">{opening ? opening.name : 'Your repertoire'}</h2>
            <span className="rounded-full bg-ink-700 px-2.5 py-1 text-xs font-semibold text-slate-200 tabular-nums">
              {s.found}/{s.asked} found
            </span>
          </div>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Line to drill
            <select
              className="h-10 rounded-lg bg-ink-900 px-2 text-sm text-slate-100 ring-1 ring-ink-600 outline-none"
              value={opening?.key ?? ''}
              onChange={(e) => onPickOpening(openings.find((o) => o.key === e.target.value) ?? null)}
            >
              <option value="">Most common moves (all openings)</option>
              {openings.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.name} ({o.games})
                </option>
              ))}
            </select>
          </label>
          {opening && <p className="font-mono text-xs break-words text-slate-500">Your line: {formatLine(opening.line)}</p>}
          <p className="text-xs text-slate-500">{opName ?? 'Starting position'}</p>
        </section>

        <section className="card flex flex-col gap-3 p-3 sm:p-4" aria-live="polite">
          {s.status === 'opponent' && (
            <p className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 size={15} className="animate-spin" /> Opponent is moving…
            </p>
          )}
          {s.status === 'your-turn' && (
            <p className="text-sm text-slate-200">
              <span className="font-semibold">Your move</span> as {color === 'w' ? 'White' : 'Black'} — play what you would in a game.
              {s.opponentNote && <span className="mt-1 block text-xs text-slate-500">Last reply: {s.opponentNote}</span>}
            </p>
          )}
          {s.status === 'grading' && (
            <p className="flex items-center gap-2 text-sm text-slate-400">
              <Loader2 size={15} className="animate-spin" /> Stockfish is checking your move…
            </p>
          )}
          {fb && s.status !== 'grading' && <FeedbackCard fb={fb} />}
          {s.status === 'rejected' && (
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-ghost" onClick={retry}>
                <RotateCcw size={15} /> Try again
              </button>
              {fb?.best && (
                <button className="btn btn-primary" onClick={playBest}>
                  <Play size={15} /> Play {fb.best.san} &amp; continue
                </button>
              )}
            </div>
          )}
          {s.status === 'done' && (
            <div className="flex flex-col gap-2">
              <p className="flex items-center gap-2 font-bold text-slate-100">
                <Trophy size={18} className="text-accent" /> Drill complete — {s.found}/{s.asked} moves found first try
              </p>
              <p className="font-mono text-xs break-words text-slate-400">{formatLine(s.path)}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-ink-700 pt-3">
            <button className="btn btn-ghost" onClick={restart}>
              <RotateCcw size={15} /> Restart drill
            </button>
          </div>
        </section>

        {s.path.length > 0 && (
          <section className="card p-3 sm:p-4">
            <div className="text-xs font-semibold text-slate-500">Moves</div>
            <p className="mt-1 font-mono text-sm break-words text-slate-300">{formatLine(s.path)}</p>
          </section>
        )}
      </div>
    </div>
  );
}

function FeedbackCard({ fb }: { fb: Feedback }) {
  const cls = fb.result.classification;
  const meta = CLASS_META[cls];
  const isTop = fb.best?.uci === fb.result.uci;
  return (
    <div className="rounded-lg p-3" style={{ background: `${meta.color}1f` }}>
      <div className="flex items-center gap-2">
        <ClassIcon cls={cls} size={22} />
        <span className="font-bold text-slate-100">
          {fb.result.san} — {meta.label}
        </span>
        {fb.accepted ? <Check size={18} className="ml-auto text-emerald-400" /> : <X size={18} className="ml-auto text-red-400" />}
      </div>
      <p className="mt-1 text-sm text-slate-300">
        {fb.accepted
          ? isTop
            ? 'That’s Stockfish’s top choice.'
            : `Sound move (−${fb.result.loss.toFixed(1)}% win chance). Stockfish slightly prefers ${fb.best?.san ?? '—'}.`
          : `This gives away ${Math.round(fb.result.loss)}% winning chances${fb.result.reply ? `; the engine answers ${fb.result.reply.san}` : ''}. Best is ${fb.best?.san ?? '—'} (green arrow).`}
      </p>
      {fb.usual && (
        <p className="mt-1 flex items-start gap-1.5 text-xs text-slate-400">
          <Lightbulb size={13} className="mt-0.5 shrink-0 text-accent" />
          {fb.matchedRepertoire ? 'This is the move you usually play here.' : `You usually play ${fb.usual.san} here${!fb.accepted && fb.usual.uci !== fb.best?.uci ? ' (yellow arrow)' : ''}.`}
        </p>
      )}
    </div>
  );
}
