import type { Classification, Phase } from '../types.ts';

/** Mate scores are mapped to ±(MATE_SCORE - 10·distance) centipawns. */
export const MATE_SCORE = 10000;
/** Clamp used for graphing (±10 pawns). */
export const GRAPH_CP_LIMIT = 1000;

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Converts an engine score (cp or mate, any perspective) into bounded centipawns. */
export function scoreToCp(cp: number | null, mate: number | null): number {
  if (mate !== null && mate !== undefined) {
    if (mate === 0) return -MATE_SCORE; // side to move is checkmated
    return Math.sign(mate) * (MATE_SCORE - Math.min(Math.abs(mate), 100) * 10);
  }
  return cp ?? 0;
}

/** Standard logistic Win% curve (0–100) from centipawns. */
export function winPercent(cp: number): number {
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Per-move accuracy from the Win% drop. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  const loss = Math.max(0, winBefore - winAfter);
  return clamp(103.1668 * Math.exp(-0.04354 * loss) - 3.1669, 0, 100);
}

/**
 * Game accuracy: blends the arithmetic mean with a (floored) harmonic mean so that a
 * single blunder drags the score down meaningfully without collapsing the whole game.
 */
export function gameAccuracy(accuracies: number[]): number {
  if (accuracies.length === 0) return 100;
  const mean = accuracies.reduce((a, b) => a + b, 0) / accuracies.length;
  const floored = accuracies.map((a) => Math.max(a, 15));
  const harmonic = floored.length / floored.reduce((s, a) => s + 1 / a, 0);
  return clamp((mean + harmonic) / 2, 0, 100);
}

/** Graph value in [-1, 1] (White advantage) derived from bounded centipawns. */
export function advantageFromCp(whiteCp: number): number {
  return (winPercent(clamp(whiteCp, -GRAPH_CP_LIMIT * 3, GRAPH_CP_LIMIT * 3)) - 50) / 50;
}

export function formatEval(whiteCp: number, whiteMate: number | null): string {
  if (whiteMate !== null) {
    if (whiteMate === 0) return '#';
    return `${whiteMate > 0 ? '' : '-'}M${Math.abs(whiteMate)}`;
  }
  const p = whiteCp / 100;
  return `${p > 0 ? '+' : ''}${p.toFixed(Math.abs(p) >= 10 ? 0 : 1)}`;
}

// ---------------------------------------------------------------------------
// Estimated game rating
// ---------------------------------------------------------------------------

/** Piecewise-linear accuracy → rating anchor curve (calibrated against Chess.com-like bands). */
const ACC_ANCHORS: [number, number][] = [
  [0, 100],
  [40, 250],
  [50, 400],
  [60, 600],
  [65, 750],
  [70, 980],
  [75, 1150],
  [80, 1450],
  [82, 1600],
  [85, 1800],
  [88, 2000],
  [90, 2150],
  [93, 2400],
  [96, 2700],
  [98, 2900],
  [100, 3100],
];

export function ratingFromAccuracy(acc: number): number {
  const a = clamp(acc, 0, 100);
  for (let i = 1; i < ACC_ANCHORS.length; i++) {
    const [x1, y1] = ACC_ANCHORS[i];
    const [x0, y0] = ACC_ANCHORS[i - 1];
    if (a <= x1) return y0 + ((a - x0) / (x1 - x0)) * (y1 - y0);
  }
  return ACC_ANCHORS[ACC_ANCHORS.length - 1][1];
}

export interface RatingInputs {
  accuracy: number;
  playerRating?: number;
  phaseAccuracy: Record<Phase, number | null>;
  counts: Record<Classification, number>;
  /** Non-book moves played by the side. */
  moves: number;
}

/**
 * Chess.com-style "Estimated Game Rating". Anchored on accuracy, nudged toward the
 * player's actual rating (bounded), penalised for blunders/misses and rewarded for
 * brilliant/great finds, with a small phase-consistency adjustment. Short games are
 * shrunk toward the rating context because accuracy is noisy with few moves.
 */
export function estimateGameRating(inp: RatingInputs): number {
  const context = inp.playerRating ?? 1200;
  let est = ratingFromAccuracy(inp.accuracy);

  // Pull toward rating context (bounded so a bad game by a strong player still reads low).
  est += clamp((context - est) * 0.15, -150, 150);

  const per40 = (n: number) => (inp.moves > 0 ? (n / inp.moves) * 40 : 0);
  est -= per40(inp.counts.blunder) * 45;
  est -= per40(inp.counts.miss) * 30;
  est -= per40(inp.counts.mistake) * 12;
  est += Math.min(3, inp.counts.brilliant) * 40 + Math.min(4, inp.counts.great) * 15;

  // Phase consistency: reward balanced play, penalise a collapsed phase.
  const phases = Object.values(inp.phaseAccuracy).filter((v): v is number => v !== null);
  if (phases.length >= 2) {
    const worst = Math.min(...phases);
    if (worst < inp.accuracy - 15) est -= 40;
    else if (worst >= inp.accuracy - 4) est += 25;
  }

  // Shrink toward context for very short games.
  if (inp.moves < 12) {
    const w = inp.moves / 12;
    est += (context - est) * (1 - w) * 0.5;
  }
  return Math.round(clamp(est, 100, 3200) / 50) * 50;
}

export const CLASSIFICATION_ORDER: Classification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

export function emptyCounts(): Record<Classification, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}
