import type { EngineLine } from '../engine/stockfish.ts';
import type { Classification, GameAnalysis, GameMeta, MoveAnalysis, Phase, PositionEval, SideSummary } from '../types.ts';
import { legalMoveCount, phaseOf, pvToSan, sideToMove, terminalState } from './chessUtils.ts';
import { classifyMove, sideToMoveWin, type PrevMoveContext } from './classify.ts';
import { explainMove } from './explain.ts';
import { emptyCounts, estimateGameRating, gameAccuracy, MATE_SCORE, scoreToCp } from './metrics.ts';
import { detectOpening } from './openingBook.ts';
import { parsePgn, parseTimeControl } from './pgn.ts';

/** Bump when classification/accuracy logic changes so cached analyses are recomputed. */
export const ANALYSIS_VERSION = 4;

export type Evaluator = (
  fen: string,
  opts: { depth: number; multiPV: number; signal?: AbortSignal; onDepth?: (fraction: number) => void },
) => Promise<{ lines: EngineLine[]; depth: number }>;

export interface AnalyzeProgress {
  done: number;
  total: number;
  fraction: number;
  stage: 'evaluating' | 'classifying' | 'done';
  positions: (PositionEval | undefined)[];
}

export interface AnalyzeOptions {
  depth: number;
  evaluator: Evaluator;
  signal?: AbortSignal;
  onProgress?: (p: AnalyzeProgress) => void;
}

/** Builds a PositionEval (with SAN lines and White-perspective score) from raw engine lines. */
export function buildPositionEval(fen: string, lines: EngineLine[], depth: number): PositionEval {
  const stm = sideToMove(fen);
  const terminal = terminalState(fen);
  if (terminal) {
    const whiteCp = terminal === 'checkmate' ? (stm === 'w' ? -MATE_SCORE : MATE_SCORE) : 0;
    return { fen, depth, lines: [], terminal, whiteCp, whiteMate: terminal === 'checkmate' ? 0 : null };
  }
  const outLines = lines
    .filter((l) => l.pv.length > 0)
    .map((l) => {
      const pvSan = pvToSan(fen, l.pv, 12);
      return { uci: l.pv[0], san: pvSan[0] ?? l.pv[0], cp: l.cp, mate: l.mate, pv: l.pv.slice(0, 16), pvSan };
    });
  const top = outLines[0];
  const sign = stm === 'w' ? 1 : -1;
  const whiteCp = top ? sign * scoreToCp(top.cp, top.mate) : 0;
  const whiteMate = top && top.mate !== null ? sign * top.mate : null;
  return { fen, depth, lines: outLines, whiteCp, whiteMate };
}

function abortIfNeeded(signal?: AbortSignal) {
  if (signal?.aborted) {
    const e = new Error('Analysis cancelled');
    e.name = 'AbortError';
    throw e;
  }
}

export async function analyzeGame(meta: GameMeta, pgn: string, opts: AnalyzeOptions): Promise<GameAnalysis> {
  const parsed = parsePgn(pgn);
  const fens = [parsed.initialFen, ...parsed.moves.map((m) => m.after)];
  const total = fens.length;
  const positions: (PositionEval | undefined)[] = new Array(total).fill(undefined);
  const report = (done: number, partial: number, stage: AnalyzeProgress['stage']) =>
    opts.onProgress?.({ done, total, fraction: Math.min(1, (done + partial) / total), stage, positions });

  report(0, 0, 'evaluating');
  // 1) Evaluate every position with MultiPV 2.
  for (let i = 0; i < total; i++) {
    abortIfNeeded(opts.signal);
    const fen = fens[i];
    if (terminalState(fen)) {
      positions[i] = buildPositionEval(fen, [], 0);
    } else {
      const res = await opts.evaluator(fen, {
        depth: opts.depth,
        multiPV: 2,
        signal: opts.signal,
        onDepth: (f) => report(i, f, 'evaluating'),
      });
      positions[i] = buildPositionEval(fen, res.lines, res.depth);
    }
    report(i + 1, 0, 'evaluating');
  }
  report(total, 0, 'classifying');
  const evals = positions as PositionEval[];
  return buildAnalysis(meta, pgn, opts.depth, evals);
}

/** Pure step 2: classification + metrics from already-evaluated positions. */
export function buildAnalysis(meta: GameMeta, pgn: string, depth: number, evals: PositionEval[]): GameAnalysis {
  const parsed = parsePgn(pgn);
  const { plies: bookPlies, opening } = detectOpening(parsed.moves.map((m) => m.after));
  const tc = parseTimeControl(meta.timeControl ?? parsed.headers.TimeControl);
  const lastClock: Record<'w' | 'b', number | undefined> = { w: tc?.base, b: tc?.base };
  const names = { w: meta.white.username || 'White', b: meta.black.username || 'Black' };

  const moves: MoveAnalysis[] = [];
  let phaseRank = 0; // monotonic: 0 opening, 1 middlegame, 2 endgame
  const phases: Phase[] = ['opening', 'middlegame', 'endgame'];
  const initialFullmove = parseInt(parsed.initialFen.split(' ')[5] ?? '1', 10) || 1;

  for (let i = 0; i < parsed.moves.length; i++) {
    const m = parsed.moves[i];
    const before = evals[i];
    const after = evals[i + 1];
    const isBook = i < bookPlies;
    const moveNumber = parseInt(m.before.split(' ')[5] ?? `${initialFullmove}`, 10);

    const prevMove = moves[i - 1];
    let prev: PrevMoveContext | undefined;
    if (prevMove) {
      prev = {
        classification: prevMove.classification,
        loss: prevMove.loss,
        to: prevMove.to,
        isCapture: prevMove.isCapture,
        moverWinBeforeOpponentMove: 100 - prevMove.winBefore,
      };
    }

    const res = classifyMove({
      color: m.color,
      fenBefore: m.before,
      fenAfter: m.after,
      playedUci: m.uci,
      to: m.to,
      piece: m.piece,
      isCapture: m.isCapture,
      captured: m.captured,
      before,
      after,
      isBook,
      legalMoves: legalMoveCount(m.before),
      prev,
    });

    const p = phaseOf(m.before, moveNumber, isBook);
    phaseRank = Math.max(phaseRank, phases.indexOf(p));
    const phase = phases[phaseRank];

    // Clock / time usage.
    const clock = parsed.clocks[i];
    let timeSpent: number | undefined;
    if (clock !== undefined && tc && !tc.daily) {
      const prevClock = lastClock[m.color];
      if (prevClock !== undefined) timeSpent = Math.max(0, +(prevClock - clock + tc.increment).toFixed(1));
      lastClock[m.color] = clock;
    }

    const best = before.lines[0];
    const bookInfo = isBook ? (detectOpening(parsed.moves.slice(0, i + 1).map((x) => x.after)).opening ?? undefined) : undefined;
    const comment = explainMove({
      classification: res.classification,
      color: m.color,
      moveNumber,
      san: m.san,
      piece: m.piece,
      to: m.to,
      captured: m.captured,
      fenBefore: m.before,
      fenAfter: m.after,
      before,
      after,
      winBefore: res.winBefore,
      winAfter: res.winAfter,
      loss: res.loss,
      secondBestGap: res.secondBestGap,
      materialSwing: res.materialSwing,
      bestSan: best && !res.playedIsBest ? best.san : null,
      moverName: names[m.color],
      opponentName: names[m.color === 'w' ? 'b' : 'w'],
      opening: bookInfo?.name,
      prev: prevMove
        ? { san: prevMove.san, classification: prevMove.classification, moveNumber: prevMove.moveNumber, color: prevMove.color }
        : undefined,
    });

    moves.push({
      ply: i + 1,
      moveNumber,
      color: m.color,
      san: m.san,
      uci: m.uci,
      from: m.from,
      to: m.to,
      piece: m.piece,
      captured: m.captured,
      promotion: m.promotion,
      isCapture: m.isCapture,
      isCheck: m.isCheck,
      fenBefore: m.before,
      fenAfter: m.after,
      classification: res.classification,
      winBefore: res.winBefore,
      winAfter: res.winAfter,
      loss: res.loss,
      accuracy: res.accuracy,
      bestUci: best?.uci ?? null,
      bestSan: best?.san ?? null,
      bestPvSan: best?.pvSan ?? [],
      secondBestGap: res.secondBestGap,
      phase,
      clock,
      timeSpent,
      comment,
      opening: bookInfo,
      materialSwing: res.materialSwing,
      isSacrifice: res.isSacrifice,
    });
  }

  const summarize = (color: 'w' | 'b'): SideSummary => {
    const mine = moves.filter((mv) => mv.color === color);
    const scored = mine.filter((mv) => mv.classification !== 'book');
    const counts = emptyCounts();
    for (const mv of mine) counts[mv.classification as Classification]++;
    const phaseAccuracy: Record<Phase, number | null> = { opening: null, middlegame: null, endgame: null };
    for (const ph of phases) {
      const accs = scored.filter((mv) => mv.phase === ph).map((mv) => mv.accuracy);
      phaseAccuracy[ph] = accs.length ? gameAccuracy(accs) : null;
    }
    const accuracy = gameAccuracy(scored.map((mv) => mv.accuracy));
    const player = color === 'w' ? meta.white : meta.black;
    return {
      accuracy,
      phaseAccuracy,
      counts,
      moves: scored.length,
      estimatedRating: estimateGameRating({ accuracy, playerRating: player.rating, phaseAccuracy, counts, moves: scored.length }),
    };
  };

  return {
    id: meta.id,
    version: ANALYSIS_VERSION,
    meta,
    pgn,
    depth,
    createdAt: Date.now(),
    initialFen: parsed.initialFen,
    positions: evals,
    moves,
    white: summarize('w'),
    black: summarize('b'),
    opening: opening ? { ...opening, plies: bookPlies } : undefined,
    timeControl: tc ? { base: tc.base, increment: tc.increment } : null,
  };
}

/** Win% for White at a position (used by charts and the eval bar). */
export function whiteWin(pos: PositionEval): number {
  const stmWin = sideToMoveWin(pos);
  return sideToMove(pos.fen) === 'w' ? stmWin : 100 - stmWin;
}
