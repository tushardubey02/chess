import { Chess, type Square } from 'chess.js';
import type { Color, Phase } from '../types.ts';

export const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

export function sideToMove(fen: string): Color {
  return fen.split(' ')[1] === 'b' ? 'b' : 'w';
}

export function opposite(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

/** Counts material from FEN placement. */
export function materialCount(fen: string): { w: number; b: number; wNonPawn: number; bNonPawn: number; queens: number } {
  const placement = fen.split(' ')[0];
  let w = 0;
  let b = 0;
  let wNonPawn = 0;
  let bNonPawn = 0;
  let queens = 0;
  for (const ch of placement) {
    const lower = ch.toLowerCase();
    const v = PIECE_VALUES[lower];
    if (v === undefined) continue;
    if (lower === 'q') queens++;
    if (ch === lower) {
      b += v;
      if (lower !== 'p') bNonPawn += v;
    } else {
      w += v;
      if (lower !== 'p') wNonPawn += v;
    }
  }
  return { w, b, wNonPawn, bNonPawn, queens };
}

/** Material balance from `color`'s perspective. */
export function materialBalance(fen: string, color: Color): number {
  const m = materialCount(fen);
  return color === 'w' ? m.w - m.b : m.b - m.w;
}

/** Captured pieces per side relative to the starting material (for player headers). */
export function capturedPieces(fen: string): { byWhite: string[]; byBlack: string[]; diff: number } {
  const start: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
  const counts: Record<string, number> = {};
  for (const ch of fen.split(' ')[0]) {
    if (/[pnbrqPNBRQ]/.test(ch)) counts[ch] = (counts[ch] ?? 0) + 1;
  }
  const byWhite: string[] = []; // black pieces White has captured
  const byBlack: string[] = [];
  for (const p of ['q', 'r', 'b', 'n', 'p']) {
    const missingBlack = Math.max(0, start[p] - (counts[p] ?? 0));
    const missingWhite = Math.max(0, start[p] - (counts[p.toUpperCase()] ?? 0));
    for (let i = 0; i < missingBlack; i++) byWhite.push(p);
    for (let i = 0; i < missingWhite; i++) byBlack.push(p);
  }
  const m = materialCount(fen);
  return { byWhite, byBlack, diff: m.w - m.b };
}

export function uciToMove(uci: string): { from: string; to: string; promotion?: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined };
}

/** Converts a UCI PV into SAN, stopping at the first illegal move. */
export function pvToSan(fen: string, pv: string[], max = 12): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      const m = chess.move(uciToMove(uci));
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}

export function uciToSan(fen: string, uci: string): string | null {
  return pvToSan(fen, [uci], 1)[0] ?? null;
}

/** FENs reached by playing a UCI PV from `fen` (excluding the start position). */
export function pvFens(fen: string, pv: string[], max = 12): { fen: string; uci: string; san: string; captured?: string; color: Color }[] {
  const chess = new Chess(fen);
  const out: { fen: string; uci: string; san: string; captured?: string; color: Color }[] = [];
  for (const uci of pv.slice(0, max)) {
    try {
      const m = chess.move(uciToMove(uci));
      out.push({ fen: chess.fen(), uci, san: m.san, captured: m.captured, color: m.color });
    } catch {
      break;
    }
  }
  return out;
}

/**
 * Material balance (for `color`) after the dust settles along a PV: plays up to `plies`
 * moves and keeps extending while the last move was a capture (max +4 plies).
 */
export function settledBalance(fen: string, pv: string[], color: Color, plies = 4): number {
  const steps = pvFens(fen, pv, plies + 4);
  if (steps.length === 0) return materialBalance(fen, color);
  let end = Math.min(plies, steps.length) - 1;
  while (end + 1 < steps.length && steps[end].captured) end++;
  return materialBalance(steps[end].fen, color);
}

/**
 * Material the opponent could win by capturing the piece on `square` right away,
 * using a crude static exchange (captured value minus attacker value when the square
 * is defended). Returns 0 when the piece is safe.
 */
export function offeredValue(fenAfter: string, square: string): number {
  const chess = new Chess(fenAfter);
  const target = chess.get(square as Square);
  if (!target || target.type === 'k') return 0;
  const gain = PIECE_VALUES[target.type];
  let best = 0;
  const captures = chess.moves({ verbose: true }).filter((m) => m.to === square && m.captured);
  for (const cap of captures) {
    const attacker = PIECE_VALUES[cap.piece];
    const probe = new Chess(fenAfter);
    probe.move({ from: cap.from, to: cap.to, promotion: cap.promotion });
    const defended = probe.moves({ verbose: true }).some((m) => m.to === square && m.captured);
    best = Math.max(best, defended ? gain - attacker : gain);
  }
  return best;
}

export function inCheck(fen: string): boolean {
  return new Chess(fen).inCheck();
}

/** Does the PV capture on `square` within the first `plies` moves? */
export function pvCapturesOn(fen: string, pv: string[], square: string, plies = 3): boolean {
  return pvFens(fen, pv, plies).some((s) => !!s.captured && s.uci.slice(2, 4) === square);
}

/** Number of legal moves in a position. */
export function legalMoveCount(fen: string): number {
  return new Chess(fen).moves().length;
}

export function terminalState(fen: string): 'checkmate' | 'stalemate' | 'draw' | null {
  const c = new Chess(fen);
  if (c.isCheckmate()) return 'checkmate';
  if (c.isStalemate()) return 'stalemate';
  if (c.isInsufficientMaterial()) return 'draw';
  return null;
}

/**
 * Game phase for a position. Opening while still in book / early with little traded;
 * endgame once non-pawn material is low. Callers enforce monotonic progression.
 */
export function phaseOf(fen: string, moveNumber: number, inBook: boolean): Phase {
  const m = materialCount(fen);
  const npm = m.wNonPawn + m.bNonPawn;
  if (npm <= 26 || (m.queens === 0 && npm <= 32)) return 'endgame';
  if (inBook || (moveNumber <= 12 && npm >= 52)) return 'opening';
  return 'middlegame';
}

export const PIECE_UNICODE: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};
