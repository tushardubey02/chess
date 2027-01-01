import { Chess, type Square } from 'chess.js';
import { useCallback, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Chessboard, type Arrow, type PieceDropHandlerArgs, type SquareHandlerArgs } from 'react-chessboard';
import type { Classification } from '../types.ts';
import { BookOpen, Check, Star, ThumbsUp } from 'lucide-react';
import { CLASS_META } from './ClassBadge.tsx';

export interface BoardArrow {
  from: string;
  to: string;
  color: string;
}

export const ARROW_COLORS = {
  best: 'rgba(129, 182, 76, 0.9)',
  threat: 'rgba(214, 64, 58, 0.85)',
  line: 'rgba(92, 139, 176, 0.9)',
  user: 'rgba(247, 198, 49, 0.9)',
};

interface Props {
  id?: string;
  fen: string;
  orientation: 'white' | 'black';
  arrows?: BoardArrow[];
  lastMove?: { from: string; to: string } | null;
  lastMoveColor?: string;
  badge?: { square: string; cls: Classification } | null;
  /** Color allowed to move pieces (null = view-only). */
  movableColor?: 'w' | 'b' | null;
  onMove?: (from: string, to: string, promotion?: string) => boolean;
  onSwipe?: (dir: 'next' | 'prev') => void;
  animationMs?: number;
}

const LIGHT = '#ebecd0';
const DARK = '#739552';

export function Board({
  id = 'board',
  fen,
  orientation,
  arrows = [],
  lastMove,
  lastMoveColor = 'rgba(255, 235, 59, 0.45)',
  badge,
  movableColor = null,
  onMove,
  onSwipe,
  animationMs = 180,
}: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const touchStart = useRef<{ x: number; y: number; t: number } | null>(null);

  const legalTargets = useMemo(() => {
    if (!selected || !movableColor) return [] as { to: string; capture: boolean }[];
    try {
      const c = new Chess(fen);
      return c.moves({ square: selected as Square, verbose: true }).map((m) => ({ to: m.to, capture: !!m.captured }));
    } catch {
      return [];
    }
  }, [selected, fen, movableColor]);

  // Reset selection when the position changes.
  const lastFen = useRef(fen);
  if (lastFen.current !== fen) {
    lastFen.current = fen;
    if (selected) setSelected(null);
  }

  const squareStyles = useMemo(() => {
    const s: Record<string, CSSProperties> = {};
    if (lastMove) {
      s[lastMove.from] = { background: lastMoveColor };
      s[lastMove.to] = { background: lastMoveColor };
    }
    if (selected) s[selected] = { background: 'rgba(255, 235, 59, 0.55)' };
    for (const t of legalTargets) {
      s[t.to] = t.capture
        ? { background: 'radial-gradient(circle, transparent 58%, rgba(0,0,0,0.28) 60%)' }
        : { background: 'radial-gradient(circle, rgba(0,0,0,0.25) 22%, transparent 24%)' };
    }
    return s;
  }, [lastMove, lastMoveColor, selected, legalTargets]);

  const tryMove = useCallback(
    (from: string, to: string): boolean => {
      if (!onMove || !movableColor) return false;
      try {
        const c = new Chess(fen);
        const piece = c.get(from as Square);
        if (!piece || piece.color !== movableColor) return false;
        const isPromo = piece.type === 'p' && (to[1] === '8' || to[1] === '1');
        const ok = onMove(from, to, isPromo ? 'q' : undefined);
        if (ok) setSelected(null);
        return ok;
      } catch {
        return false;
      }
    },
    [fen, onMove, movableColor],
  );

  const onPieceDrop = useCallback(
    ({ sourceSquare, targetSquare }: PieceDropHandlerArgs) => {
      if (!targetSquare) return false;
      return tryMove(sourceSquare, targetSquare);
    },
    [tryMove],
  );

  const onSquareClick = useCallback(
    ({ square, piece }: SquareHandlerArgs) => {
      if (!movableColor) return;
      if (selected && legalTargets.some((t) => t.to === square)) {
        tryMove(selected, square);
        return;
      }
      if (piece && piece.pieceType[0] === movableColor) setSelected(square === selected ? null : square);
      else setSelected(null);
    },
    [movableColor, selected, legalTargets, tryMove],
  );

  const boardArrows: Arrow[] = useMemo(
    () => arrows.filter((a) => a.from !== a.to).map((a) => ({ startSquare: a.from, endSquare: a.to, color: a.color })),
    [arrows],
  );

  const squareRenderer = useCallback(
    ({ square, children }: SquareHandlerArgs & { children?: React.ReactNode }) => (
      <div style={{ width: '100%', height: '100%', position: 'relative', ...squareStyles[square] }}>
        {children}
        {badge && badge.square === square && (
          <div
            key={`${badge.square}-${badge.cls}-${fen}`}
            className="badge-pop pointer-events-none absolute z-10"
            style={{ top: '-12%', right: '-12%', width: '46%', height: '46%' }}
          >
            <BadgeFill cls={badge.cls} />
          </div>
        )}
      </div>
    ),
    [squareStyles, badge, fen],
  );

  const handleTouchStart = (e: React.TouchEvent) => {
    if (!onSwipe || movableColor) return;
    const t = e.touches[0];
    touchStart.current = { x: t.clientX, y: t.clientY, t: Date.now() };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!onSwipe || !touchStart.current) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.current.x;
    const dy = t.clientY - touchStart.current.y;
    const dt = Date.now() - touchStart.current.t;
    touchStart.current = null;
    if (dt < 600 && Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) onSwipe(dx < 0 ? 'next' : 'prev');
  };

  return (
    <div className="relative w-full select-none" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}>
      <Chessboard
        options={{
          id,
          position: fen,
          boardOrientation: orientation,
          arrows: boardArrows,
          allowDragging: !!movableColor,
          canDragPiece: ({ piece }) => !!movableColor && piece.pieceType[0] === movableColor,
          onPieceDrop,
          onSquareClick,
          squareRenderer,
          animationDurationInMs: animationMs,
          darkSquareStyle: { backgroundColor: DARK },
          lightSquareStyle: { backgroundColor: LIGHT },
          boardStyle: { borderRadius: '6px', overflow: 'visible', boxShadow: '0 8px 30px rgba(0,0,0,0.35)' },
          allowDrawingArrows: true,
          clearArrowsOnPositionChange: true,
          darkSquareNotationStyle: { color: LIGHT, fontWeight: 600 },
          lightSquareNotationStyle: { color: DARK, fontWeight: 600 },
          dragActivationDistance: 4,
        }}
      />
    </div>
  );
}

/** Scalable SVG badge so it always fits ~45% of a square at any board size. */
function BadgeFill({ cls }: { cls: Classification }) {
  const meta = CLASS_META[cls];
  const iconProps = { x: 22, y: 22, width: 56, height: 56, color: '#fff' };
  let inner: React.ReactNode;
  if (cls === 'best') inner = <Star {...iconProps} fill="#fff" strokeWidth={0} />;
  else if (cls === 'excellent') inner = <ThumbsUp {...iconProps} fill="#fff" strokeWidth={1.5} />;
  else if (cls === 'good') inner = <Check {...iconProps} strokeWidth={4} />;
  else if (cls === 'book') inner = <BookOpen {...iconProps} strokeWidth={2.6} />;
  else
    inner = (
      <text x="50" y="52" textAnchor="middle" dominantBaseline="central" fill="#fff" fontWeight="900" fontSize={meta.symbol.length > 1 ? 46 : 60} fontFamily="system-ui, sans-serif" letterSpacing="-3">
        {meta.symbol}
      </text>
    );
  return (
    <svg viewBox="0 0 100 100" width="100%" height="100%" style={{ filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.55))' }}>
      <circle cx="50" cy="50" r="48" fill={meta.color} stroke="#fff" strokeWidth="5" />
      {inner}
    </svg>
  );
}
