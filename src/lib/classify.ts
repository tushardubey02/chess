import type { Classification, Color, PositionEval } from '../types.ts';
import { inCheck, materialBalance, offeredValue, PIECE_VALUES, pvCapturesOn, settledBalance } from './chessUtils.ts';
import { clamp, moveAccuracy, scoreToCp, winPercent } from './metrics.ts';

/** Win% (0–100) for the side to move in an evaluated position. */
export function sideToMoveWin(pos: PositionEval): number {
  if (pos.terminal === 'checkmate') return 0;
  if (pos.terminal === 'stalemate' || pos.terminal === 'draw') return 50;
  const l = pos.lines[0];
  if (!l) return 50;
  return winPercent(scoreToCp(l.cp, l.mate));
}

export function lineWin(line: { cp: number | null; mate: number | null }): number {
  return winPercent(scoreToCp(line.cp, line.mate));
}

export interface PrevMoveContext {
  classification: Classification;
  loss: number;
  to: string;
  isCapture: boolean;
  /** Win% of the *current* mover before the opponent's previous move. */
  moverWinBeforeOpponentMove: number;
}

export interface ClassifyInput {
  color: Color;
  fenBefore: string;
  fenAfter: string;
  playedUci: string;
  to: string;
  piece: string;
  isCapture: boolean;
  captured?: string;
  before: PositionEval;
  after: PositionEval;
  isBook: boolean;
  legalMoves: number;
  prev?: PrevMoveContext;
}

export interface ClassifyResult {
  classification: Classification;
  winBefore: number;
  winAfter: number;
  loss: number;
  accuracy: number;
  secondBestGap: number | null;
  isSacrifice: boolean;
  materialSwing: number;
  playedIsBest: boolean;
}

export const THRESHOLDS = {
  best: 0.5,
  excellent: 2,
  good: 5,
  inaccuracy: 10,
  mistake: 20,
  brilliantMaxLoss: 1.5,
  brilliantMinWin: 45,
  greatGap: 10,
  missMinLoss: 15,
};

export function classifyMove(inp: ClassifyInput): ClassifyResult {
  const winBefore = sideToMoveWin(inp.before);
  const winAfter = 100 - sideToMoveWin(inp.after);
  const best = inp.before.lines[0];
  const second = inp.before.lines[1];
  const playedIsBest = !!best && best.uci === inp.playedUci;
  const deliveredMate = inp.after.terminal === 'checkmate';
  const loss = playedIsBest || deliveredMate ? 0 : clamp(winBefore - winAfter, 0, 100);
  const accuracy = moveAccuracy(winBefore, winBefore - loss);
  const secondBestGap = best && second ? Math.max(0, lineWin(best) - lineWin(second)) : null;

  // Material outcome along the opponent's best reply line.
  const balanceBefore = materialBalance(inp.fenBefore, inp.color);
  const settled = settledBalance(inp.fenAfter, inp.after.lines[0]?.pv ?? [], inp.color, 4);
  const materialSwing = deliveredMate ? 0 : settled - balanceBefore;
  // A sacrifice must be caused by *this* move: the moved piece is left en prise (net of
  // anything it just captured), or the opponent's best line captures it and the mover
  // ends up at least 2 points down.
  const capturedValue = inp.captured ? PIECE_VALUES[inp.captured] : 0;
  const canBeSacrificed = PIECE_VALUES[inp.piece] >= 3 && inp.piece !== 'k';
  const offeredNet = canBeSacrificed ? offeredValue(inp.fenAfter, inp.to) - capturedValue : 0;
  const takenInLine = canBeSacrificed && pvCapturesOn(inp.fenAfter, inp.after.lines[0]?.pv ?? [], inp.to, 3);
  const isSacrifice = !deliveredMate && canBeSacrificed && (offeredNet >= 2 || (takenInLine && materialSwing <= -2));

  const base = { winBefore, winAfter, loss, accuracy, secondBestGap, isSacrifice, materialSwing, playedIsBest };

  if (inp.isBook) return { ...base, classification: 'book' };
  if (inp.legalMoves <= 1) return { ...base, classification: 'best' };
  if (deliveredMate) return { ...base, classification: 'best' };

  // Mate-awareness from the mover's perspective.
  const afterLine = inp.after.lines[0];
  const allowsMate = !!afterLine && afterLine.mate !== null && afterLine.mate > 0; // opponent mates
  const hadMateAgainst = !!best && best.mate !== null && best.mate < 0;
  const moverMatesAfter = !!afterLine && afterLine.mate !== null && afterLine.mate < 0;

  // --- Brilliant: sound sacrifice that is (near-)best and keeps a non-losing position ---
  const alreadyCrushing = winBefore >= 95 && !moverMatesAfter;
  if (
    isSacrifice &&
    loss <= THRESHOLDS.brilliantMaxLoss &&
    winAfter >= THRESHOLDS.brilliantMinWin &&
    !alreadyCrushing
  ) {
    return { ...base, classification: 'brilliant' };
  }

  // --- Great: the only good move (big gap to the 2nd-best) or a non-obvious punisher ---
  const isRecapture = !!inp.prev && inp.prev.isCapture && inp.isCapture && inp.prev.to === inp.to;
  // Escaping check and grabbing free material are rarely "great" even when forced.
  const obviousCapture = inp.isCapture && (capturedValue >= PIECE_VALUES[inp.piece] || offeredValue(inp.fenAfter, inp.to) === 0);
  const wasInCheck = inCheck(inp.fenBefore);
  if (loss <= THRESHOLDS.excellent && !isRecapture && !wasInCheck && !obviousCapture && inp.legalMoves > 2) {
    const bestWin = best ? lineWin(best) : 50;
    const secondWin = second ? lineWin(second) : 50;
    // The only move that keeps the position's outcome (e.g. win → draw, draw → loss).
    const changesOutcome = bestWin >= 40 && (secondWin < 40 || (bestWin >= 70 && secondWin < 60));
    const onlyMove = secondBestGap !== null && secondBestGap >= THRESHOLDS.greatGap && changesOutcome;
    const punisher =
      !!inp.prev &&
      (inp.prev.classification === 'mistake' || inp.prev.classification === 'blunder') &&
      winAfter >= 70 &&
      winAfter - inp.prev.moverWinBeforeOpponentMove >= 20 &&
      !inp.isCapture &&
      secondBestGap !== null &&
      secondBestGap >= 5;
    if (onlyMove || punisher) return { ...base, classification: 'great' };
  }

  // --- Miss: opponent just erred, the punishing reply was missed ---
  const opponentErred =
    !!inp.prev &&
    (inp.prev.classification === 'mistake' || inp.prev.classification === 'blunder' || inp.prev.loss >= 10);
  if (opponentErred && loss >= THRESHOLDS.missMinLoss && winAfter >= 30) {
    return { ...base, classification: 'miss' };
  }

  // --- Blunder ---
  if (
    loss > THRESHOLDS.mistake ||
    (loss > 10 && winBefore >= 30 && winAfter <= 15) ||
    (allowsMate && !hadMateAgainst && loss > 5)
  ) {
    return { ...base, classification: 'blunder' };
  }
  if (loss > THRESHOLDS.inaccuracy) return { ...base, classification: 'mistake' };
  if (loss > THRESHOLDS.good) return { ...base, classification: 'inaccuracy' };
  if (loss > THRESHOLDS.excellent) return { ...base, classification: 'good' };
  if (loss > THRESHOLDS.best) return { ...base, classification: 'excellent' };
  return { ...base, classification: 'best' };
}

/** Lightweight classification of a single user-tried move (retry mode / drills). */
export function classifyLoss(loss: number): Classification {
  if (loss > THRESHOLDS.mistake) return 'blunder';
  if (loss > THRESHOLDS.inaccuracy) return 'mistake';
  if (loss > THRESHOLDS.good) return 'inaccuracy';
  if (loss > THRESHOLDS.excellent) return 'good';
  if (loss > THRESHOLDS.best) return 'excellent';
  return 'best';
}
