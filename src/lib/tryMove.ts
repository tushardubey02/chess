import { Chess } from 'chess.js';
import { getEngine } from '../engine/stockfish.ts';
import type { Classification, PositionEval } from '../types.ts';
import { buildPositionEval } from './analyze.ts';
import { classifyLoss, sideToMoveWin } from './classify.ts';

export interface TriedMoveResult {
  san: string;
  uci: string;
  fenAfter: string;
  classification: Classification;
  loss: number;
  winBefore: number;
  winAfter: number;
  /** Engine's best reply for the opponent after the tried move. */
  reply: { uci: string; san: string } | null;
  after: PositionEval;
}

/** Evaluates a position once with the interactive engine (used when no cached eval exists). */
export async function evaluatePosition(fen: string, depth = 14, multiPV = 2, signal?: AbortSignal): Promise<PositionEval> {
  const c = new Chess(fen);
  if (c.isGameOver()) return buildPositionEval(fen, [], 0);
  const res = await getEngine('interactive').analyze(fen, { depth, multiPV, signal });
  return buildPositionEval(fen, res.lines, res.depth);
}

/**
 * Plays `move` from `fenBefore`, evaluates the result with Stockfish and grades it against
 * the best achievable Win% (`before` = evaluation of fenBefore, side to move = mover).
 */
export async function gradeMove(
  fenBefore: string,
  move: { from: string; to: string; promotion?: string },
  before: PositionEval,
  depth = 14,
  signal?: AbortSignal,
): Promise<TriedMoveResult> {
  const chess = new Chess(fenBefore);
  const m = chess.move(move); // throws on illegal moves
  const uci = m.from + m.to + (m.promotion ?? '');
  const fenAfter = chess.fen();
  const after = await evaluatePosition(fenAfter, depth, 1, signal);
  const winBefore = sideToMoveWin(before);
  const winAfter = 100 - sideToMoveWin(after);
  const isBest = before.lines[0]?.uci === uci || after.terminal === 'checkmate';
  const loss = isBest ? 0 : Math.max(0, winBefore - winAfter);
  const replyLine = after.lines[0];
  return {
    san: m.san,
    uci,
    fenAfter,
    classification: classifyLoss(loss),
    loss,
    winBefore,
    winAfter,
    reply: replyLine ? { uci: replyLine.uci, san: replyLine.san } : null,
    after,
  };
}
