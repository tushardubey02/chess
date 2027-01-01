/**
 * Cross-game coaching insights computed from stored analyses (and, for result/termination
 * statistics, from all fetched Chess.com games). Everything here is derived from real
 * engine evaluations and PGN clock data — no sampled or synthetic numbers.
 */
import { userColor, userOutcome } from '../api/chesscom.ts';
import type { Classification, Color, GameAnalysis, MoveAnalysis, Phase, StoredGame, TimeClass } from '../types.ts';
import { emptyCounts } from './metrics.ts';
import { openingFamily } from './openingBook.ts';

export interface PhaseStat {
  phase: Phase;
  accuracy: number | null;
  games: number;
  blunders: number;
  mistakes: number;
  moves: number;
}

export interface TimeClassStat {
  timeClass: TimeClass;
  games: number;
  accuracy: number | null;
  wins: number;
  draws: number;
  losses: number;
}

export interface MoveBucket {
  label: string;
  from: number;
  to: number;
  blunders: number;
  mistakes: number;
  misses: number;
  moves: number;
  /** Blunders + mistakes + misses per 100 moves played in this range. */
  errorRate: number;
}

export interface TrendPoint {
  id: string;
  date: number;
  label: string;
  accuracy: number;
  rating: number;
  opponent: string;
  outcome: 'win' | 'loss' | 'draw';
}

export interface MissedTactic {
  gameId: string;
  ply: number;
  moveNumber: number;
  color: Color;
  san: string;
  bestSan: string | null;
  classification: Classification;
  loss: number;
  opponent: string;
  date: number;
  comment: string;
}

export interface TimeStats {
  gamesWithClock: number;
  timeTroubleGames: number;
  lostWithTimeLeft: { gameId: string; opponent: string; pctLeft: number; date: number }[];
  timeoutLosses: number;
  errorsUnderPressure: number;
  errorsTotalTimed: number;
  fastErrors: number;
  accuracyLowClock: number | null;
  accuracyNormalClock: number | null;
  avgTimePerPhase: Record<Phase, number | null>;
  avgTimeOnErrors: number | null;
  avgTimeOnOthers: number | null;
}

export interface OpeningInsight {
  name: string;
  color: Color;
  games: number;
  score: number;
  accuracy: number | null;
  openingAccuracy: number | null;
}

export interface Tip {
  kind: 'phase' | 'blunders' | 'time' | 'openings' | 'tactics' | 'timeclass' | 'general';
  severity: 'high' | 'medium' | 'positive';
  title: string;
  text: string;
}

export interface Insights {
  player: string;
  games: number;
  accuracy: number | null;
  estimatedRating: number | null;
  counts: Record<Classification, number>;
  userMoves: number;
  phases: PhaseStat[];
  timeClasses: TimeClassStat[];
  buckets: MoveBucket[];
  trend: TrendPoint[];
  misses: MissedTactic[];
  time: TimeStats;
  openings: OpeningInsight[];
  terminations: { wins: Record<string, number>; losses: Record<string, number>; draws: Record<string, number>; total: number };
  tips: Tip[];
}

const BUCKETS: [number, number][] = [
  [1, 10],
  [11, 20],
  [21, 30],
  [31, 40],
  [41, 50],
  [51, 999],
];

const ERROR_CLASSES: Classification[] = ['blunder', 'mistake', 'miss'];
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Picks the player to analyse: the connected account, else the most frequent name in analyses. */
export function detectPlayer(analyses: GameAnalysis[], username: string): string {
  if (username) return username;
  const freq = new Map<string, number>();
  for (const a of analyses) {
    for (const n of [a.meta.white.username, a.meta.black.username]) {
      if (!n || n === '?') continue;
      const k = n.toLowerCase();
      freq.set(k, (freq.get(k) ?? 0) + 1);
    }
  }
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] < 2) return '';
  const a = analyses.find((x) => x.meta.white.username.toLowerCase() === top[0] || x.meta.black.username.toLowerCase() === top[0])!;
  return a.meta.white.username.toLowerCase() === top[0] ? a.meta.white.username : a.meta.black.username;
}

function terminationKind(g: StoredGame, color: Color): string {
  const me = color === 'w' ? g.meta.white : g.meta.black;
  const opp = color === 'w' ? g.meta.black : g.meta.white;
  const code = me.resultCode === 'win' ? opp.resultCode : me.resultCode;
  switch (code) {
    case 'checkmated':
      return 'Checkmate';
    case 'resigned':
      return 'Resignation';
    case 'timeout':
      return 'Timeout';
    case 'abandoned':
      return 'Abandoned';
    case 'stalemate':
      return 'Stalemate';
    case 'repetition':
      return 'Repetition';
    case 'agreed':
      return 'Agreement';
    case 'insufficient':
    case 'timevsinsufficient':
      return 'Insufficient material';
    case '50move':
      return '50-move rule';
    default: {
      const t = (g.meta.termination ?? '').toLowerCase();
      if (t.includes('time')) return 'Timeout';
      if (t.includes('checkmate')) return 'Checkmate';
      if (t.includes('resign')) return 'Resignation';
      if (t.includes('abandon')) return 'Abandoned';
      if (t.includes('repetition')) return 'Repetition';
      if (t.includes('agreement')) return 'Agreement';
      if (t.includes('stalemate')) return 'Stalemate';
      return 'Other';
    }
  }
}

export function computeInsights(analysesAll: GameAnalysis[], games: StoredGame[], username: string): Insights {
  const player = detectPlayer(analysesAll, username);
  const mine = analysesAll
    .map((a) => ({ a, color: userColor(a.meta, player) }))
    .filter((x): x is { a: GameAnalysis; color: Color } => !!x.color)
    .sort((x, y) => (x.a.meta.endTime ?? x.a.createdAt) - (y.a.meta.endTime ?? y.a.createdAt));

  const counts = emptyCounts();
  let userMoves = 0;
  const phaseAcc: Record<Phase, number[]> = { opening: [], middlegame: [], endgame: [] };
  const phaseErr: Record<Phase, { b: number; m: number; moves: number }> = {
    opening: { b: 0, m: 0, moves: 0 },
    middlegame: { b: 0, m: 0, moves: 0 },
    endgame: { b: 0, m: 0, moves: 0 },
  };
  const tcMap = new Map<TimeClass, { acc: number[]; w: number; d: number; l: number; n: number }>();
  const buckets: MoveBucket[] = BUCKETS.map(([from, to]) => ({
    label: to > 900 ? `${from}+` : `${from}–${to}`,
    from,
    to,
    blunders: 0,
    mistakes: 0,
    misses: 0,
    moves: 0,
    errorRate: 0,
  }));
  const trend: TrendPoint[] = [];
  const misses: MissedTactic[] = [];
  const accs: number[] = [];
  const ratings: number[] = [];

  // Time management accumulators.
  const time: TimeStats = {
    gamesWithClock: 0,
    timeTroubleGames: 0,
    lostWithTimeLeft: [],
    timeoutLosses: 0,
    errorsUnderPressure: 0,
    errorsTotalTimed: 0,
    fastErrors: 0,
    accuracyLowClock: null,
    accuracyNormalClock: null,
    avgTimePerPhase: { opening: null, middlegame: null, endgame: null },
    avgTimeOnErrors: null,
    avgTimeOnOthers: null,
  };
  const lowAcc: number[] = [];
  const normAcc: number[] = [];
  const phaseTime: Record<Phase, number[]> = { opening: [], middlegame: [], endgame: [] };
  const errTime: number[] = [];
  const otherTime: number[] = [];

  const openingMap = new Map<string, { color: Color; name: string; n: number; pts: number; acc: number[]; oacc: number[] }>();

  for (const { a, color } of mine) {
    const side = color === 'w' ? a.white : a.black;
    const outcome = userOutcome(a.meta, player) ?? 'draw';
    const opp = color === 'w' ? a.meta.black : a.meta.white;
    const date = a.meta.endTime ?? a.createdAt;
    accs.push(side.accuracy);
    ratings.push(side.estimatedRating);
    trend.push({
      id: a.id,
      date,
      label: new Date(date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      accuracy: +side.accuracy.toFixed(1),
      rating: side.estimatedRating,
      opponent: opp.username,
      outcome,
    });
    for (const p of ['opening', 'middlegame', 'endgame'] as Phase[]) {
      const v = side.phaseAccuracy[p];
      if (v != null) phaseAcc[p].push(v);
    }
    const tc = tcMap.get(a.meta.timeClass) ?? { acc: [], w: 0, d: 0, l: 0, n: 0 };
    tc.acc.push(side.accuracy);
    tc.n++;
    if (outcome === 'win') tc.w++;
    else if (outcome === 'loss') tc.l++;
    else tc.d++;
    tcMap.set(a.meta.timeClass, tc);

    // Openings.
    const opName = openingFamily(a.opening?.name ?? a.meta.openingName ?? 'Unknown Opening');
    const ok = `${color}:${opName}`;
    const o = openingMap.get(ok) ?? { color, name: opName, n: 0, pts: 0, acc: [], oacc: [] };
    o.n++;
    o.pts += outcome === 'win' ? 1 : outcome === 'draw' ? 0.5 : 0;
    o.acc.push(side.accuracy);
    if (side.phaseAccuracy.opening != null) o.oacc.push(side.phaseAccuracy.opening);
    openingMap.set(ok, o);

    const my: MoveAnalysis[] = a.moves.filter((m) => m.color === color);
    const tcInfo = a.meta.timeClass !== 'daily' ? a.timeControl : null;
    const hasClock = !!tcInfo && my.some((m) => m.clock !== undefined);
    let minClock = Infinity;
    let finalClock: number | undefined;

    for (const m of my) {
      userMoves++;
      counts[m.classification]++;
      phaseErr[m.phase].moves++;
      if (m.classification === 'blunder') phaseErr[m.phase].b++;
      if (m.classification === 'mistake') phaseErr[m.phase].m++;
      const bucket = buckets.find((b) => m.moveNumber >= b.from && m.moveNumber <= b.to)!;
      bucket.moves++;
      if (m.classification === 'blunder') bucket.blunders++;
      else if (m.classification === 'mistake') bucket.mistakes++;
      else if (m.classification === 'miss') bucket.misses++;

      if (m.classification === 'miss' || (m.classification === 'blunder' && m.loss >= 30)) {
        misses.push({
          gameId: a.id,
          ply: m.ply,
          moveNumber: m.moveNumber,
          color,
          san: m.san,
          bestSan: m.bestSan,
          classification: m.classification,
          loss: m.loss,
          opponent: opp.username,
          date,
          comment: m.comment,
        });
      }

      if (hasClock && tcInfo && m.clock !== undefined) {
        minClock = Math.min(minClock, m.clock);
        finalClock = m.clock;
        const low = m.clock < Math.max(10, tcInfo.base * 0.1);
        const isErr = ERROR_CLASSES.includes(m.classification);
        if (m.classification !== 'book') (low ? lowAcc : normAcc).push(m.accuracy);
        if (isErr) {
          time.errorsTotalTimed++;
          if (low) time.errorsUnderPressure++;
          if (m.timeSpent !== undefined && m.timeSpent < Math.max(2, tcInfo.base * 0.005)) time.fastErrors++;
        }
        if (m.timeSpent !== undefined) {
          phaseTime[m.phase].push(m.timeSpent);
          if (m.classification !== 'book') (isErr ? errTime : otherTime).push(m.timeSpent);
        }
      }
    }

    if (hasClock && tcInfo) {
      time.gamesWithClock++;
      if (minClock < Math.max(10, tcInfo.base * 0.1)) time.timeTroubleGames++;
      const term = ((color === 'w' ? a.meta.white : a.meta.black).resultCode ?? a.meta.termination ?? '').toLowerCase();
      if (outcome === 'loss' && term.includes('time')) time.timeoutLosses++;
      else if (outcome === 'loss' && finalClock !== undefined && finalClock >= tcInfo.base * 0.5) {
        time.lostWithTimeLeft.push({ gameId: a.id, opponent: opp.username, pctLeft: (finalClock / tcInfo.base) * 100, date });
      }
    }
  }

  for (const b of buckets) b.errorRate = b.moves ? ((b.blunders + b.mistakes + b.misses) / b.moves) * 100 : 0;
  time.accuracyLowClock = lowAcc.length >= 5 ? avg(lowAcc) : null;
  time.accuracyNormalClock = normAcc.length >= 5 ? avg(normAcc) : null;
  for (const p of ['opening', 'middlegame', 'endgame'] as Phase[]) time.avgTimePerPhase[p] = avg(phaseTime[p]);
  time.avgTimeOnErrors = avg(errTime);
  time.avgTimeOnOthers = avg(otherTime);

  const phases: PhaseStat[] = (['opening', 'middlegame', 'endgame'] as Phase[]).map((p) => ({
    phase: p,
    accuracy: avg(phaseAcc[p]),
    games: phaseAcc[p].length,
    blunders: phaseErr[p].b,
    mistakes: phaseErr[p].m,
    moves: phaseErr[p].moves,
  }));

  const order: TimeClass[] = ['bullet', 'blitz', 'rapid', 'classical', 'daily', 'unknown'];
  const timeClasses: TimeClassStat[] = [...tcMap.entries()]
    .map(([timeClass, v]) => ({ timeClass, games: v.n, accuracy: avg(v.acc), wins: v.w, draws: v.d, losses: v.l }))
    .sort((a, b) => order.indexOf(a.timeClass) - order.indexOf(b.timeClass));

  const openings: OpeningInsight[] = [...openingMap.values()]
    .map((o) => ({ name: o.name, color: o.color, games: o.n, score: o.pts / o.n, accuracy: avg(o.acc), openingAccuracy: avg(o.oacc) }))
    .sort((a, b) => a.score - b.score || (a.accuracy ?? 0) - (b.accuracy ?? 0));

  // Results & terminations across all loaded and analyzed games.
  const terminations = { wins: {} as Record<string, number>, losses: {} as Record<string, number>, draws: {} as Record<string, number>, total: 0 };
  const allGames = new Map<string, StoredGame>();
  for (const g of games) allGames.set(g.meta.id, g);
  for (const a of analysesAll) if (!allGames.has(a.id)) allGames.set(a.id, { meta: a.meta, pgn: a.pgn });
  for (const g of allGames.values()) {
    const c = userColor(g.meta, player);
    const o = userOutcome(g.meta, player);
    if (!c || !o) continue;
    const k = terminationKind(g, c);
    const bag = o === 'win' ? terminations.wins : o === 'loss' ? terminations.losses : terminations.draws;
    bag[k] = (bag[k] ?? 0) + 1;
    terminations.total++;
  }

  misses.sort((a, b) => b.date - a.date || b.loss - a.loss);

  const ins: Insights = {
    player,
    games: mine.length,
    accuracy: avg(accs),
    estimatedRating: ratings.length ? Math.round(avg(ratings)!) : null,
    counts,
    userMoves,
    phases,
    timeClasses,
    buckets,
    trend,
    misses,
    time,
    openings,
    terminations,
    tips: [],
  };
  ins.tips = buildTips(ins);
  return ins;
}

function buildTips(ins: Insights): Tip[] {
  const tips: Tip[] = [];
  if (!ins.games) return tips;
  const n = ins.games;

  // Phase comparison.
  const ph = ins.phases.filter((p) => p.accuracy != null && p.games >= Math.min(2, n));
  if (ph.length >= 2) {
    const sorted = [...ph].sort((a, b) => a.accuracy! - b.accuracy!);
    const worst = sorted[0];
    const best = sorted[sorted.length - 1];
    const gap = best.accuracy! - worst.accuracy!;
    if (gap >= 4) {
      const advice: Record<Phase, string> = {
        opening: 'Review the first 10–12 moves of your main openings in the Drill tab and learn the key plans rather than memorising moves.',
        middlegame: 'Before every move, scan for checks, captures and threats for both sides — most middlegame swings are tactical.',
        endgame: 'Practise basic king-and-pawn and rook endgames; activate your king early once queens come off.',
      };
      tips.push({
        kind: 'phase',
        severity: gap >= 8 ? 'high' : 'medium',
        title: `Your ${worst.phase} is your weakest phase`,
        text: `Accuracy ${worst.accuracy!.toFixed(1)}% in the ${worst.phase} vs ${best.accuracy!.toFixed(1)}% in the ${best.phase} (${gap.toFixed(1)} points). ${advice[worst.phase]}`,
      });
    } else {
      tips.push({
        kind: 'phase',
        severity: 'positive',
        title: 'Balanced play across phases',
        text: `Your accuracy varies by only ${gap.toFixed(1)} points between phases (${ph.map((p) => `${p.phase} ${p.accuracy!.toFixed(0)}%`).join(', ')}).`,
      });
    }
  }

  // Blunder timing.
  const totalErr = ins.buckets.reduce((s, b) => s + b.blunders + b.mistakes, 0);
  const totalBlunders = ins.buckets.reduce((s, b) => s + b.blunders, 0);
  if (totalErr >= 3) {
    const key = totalBlunders >= 3 ? 'blunders' : 'errors';
    const peak = [...ins.buckets].sort((a, b) => (key === 'blunders' ? b.blunders - a.blunders : b.blunders + b.mistakes - (a.blunders + a.mistakes)))[0];
    const peakCount = key === 'blunders' ? peak.blunders : peak.blunders + peak.mistakes;
    const total = key === 'blunders' ? totalBlunders : totalErr;
    const share = (peakCount / total) * 100;
    tips.push({
      kind: 'blunders',
      severity: share >= 40 ? 'high' : 'medium',
      title: `Most of your ${key === 'blunders' ? 'blunders' : 'mistakes'} happen between moves ${peak.label}`,
      text: `${peakCount} of ${total} (${share.toFixed(0)}%) occurred in that range${peak.moves ? ` — ${peak.errorRate.toFixed(1)} errors per 100 moves there` : ''}. ${
        peak.from <= 10
          ? 'Opening slips: double-check that every developing move doesn’t hang a piece or pawn.'
          : peak.from <= 30
            ? 'This is where the position gets complex — slow down when pieces come into contact.'
            : 'Late-game errors often come from fatigue or time pressure; keep a time reserve for the ending.'
      }`,
    });
  }
  const blundersPerGame = ins.counts.blunder / n;
  if (n >= 3 && blundersPerGame <= 0.3) {
    tips.push({ kind: 'blunders', severity: 'positive', title: 'Low blunder rate', text: `Only ${ins.counts.blunder} blunders in ${n} games (${blundersPerGame.toFixed(2)} per game). Solid!` });
  }

  // Time management.
  const t = ins.time;
  if (t.gamesWithClock >= 2) {
    if (t.errorsTotalTimed >= 3 && t.errorsUnderPressure / t.errorsTotalTimed >= 0.35) {
      tips.push({
        kind: 'time',
        severity: 'high',
        title: 'Time pressure is costing you',
        text: `${t.errorsUnderPressure} of your ${t.errorsTotalTimed} blunders/mistakes/misses (${((t.errorsUnderPressure / t.errorsTotalTimed) * 100).toFixed(0)}%) came with under 10% of your clock left. You were in time trouble in ${t.timeTroubleGames} of ${t.gamesWithClock} timed games.`,
      });
    } else if (t.timeTroubleGames / t.gamesWithClock >= 0.4) {
      tips.push({
        kind: 'time',
        severity: 'medium',
        title: 'You often get low on time',
        text: `You dropped below 10% of your clock in ${t.timeTroubleGames} of ${t.gamesWithClock} games. Spend less time on routine opening moves (avg ${t.avgTimePerPhase.opening?.toFixed(1) ?? '—'}s per move).`,
      });
    }
    if (t.lostWithTimeLeft.length >= 1 && t.lostWithTimeLeft.length / Math.max(1, t.gamesWithClock) >= 0.15) {
      tips.push({
        kind: 'time',
        severity: 'medium',
        title: 'Losing with lots of time on the clock',
        text: `You lost ${t.lostWithTimeLeft.length} game${t.lostWithTimeLeft.length > 1 ? 's' : ''} with more than half your time left. Use that time on critical moves — captures, checks and moments where the evaluation can swing.`,
      });
    }
    if (t.errorsTotalTimed >= 4 && t.fastErrors / t.errorsTotalTimed >= 0.4) {
      tips.push({
        kind: 'time',
        severity: 'medium',
        title: 'Impulsive moves',
        text: `${t.fastErrors} of your ${t.errorsTotalTimed} serious errors were played almost instantly. A 3-second blunder check before moving would have caught many of them.`,
      });
    }
    if (t.timeoutLosses >= 2) {
      tips.push({ kind: 'time', severity: 'high', title: 'Losses on time', text: `${t.timeoutLosses} of your analysed losses were on time. Consider a longer time control or an increment.` });
    }
  }

  // Time classes.
  const tcs = ins.timeClasses.filter((x) => x.accuracy != null && x.games >= 2);
  if (tcs.length >= 2) {
    const s = [...tcs].sort((a, b) => b.accuracy! - a.accuracy!);
    const hi = s[0];
    const lo = s[s.length - 1];
    if (hi.accuracy! - lo.accuracy! >= 3) {
      tips.push({
        kind: 'timeclass',
        severity: 'medium',
        title: `You play best in ${hi.timeClass}`,
        text: `Average accuracy ${hi.accuracy!.toFixed(1)}% in ${hi.timeClass} vs ${lo.accuracy!.toFixed(1)}% in ${lo.timeClass}. Faster games hide the gaps in your calculation; use ${hi.timeClass} to practise.`,
      });
    }
  }

  // Openings.
  const weak = ins.openings.filter((o) => o.games >= 2 && o.score < 0.45)[0];
  if (weak) {
    tips.push({
      kind: 'openings',
      severity: weak.score <= 0.3 ? 'high' : 'medium',
      title: `Trouble in the ${weak.name} as ${weak.color === 'w' ? 'White' : 'Black'}`,
      text: `You scored ${(weak.score * 100).toFixed(0)}% in ${weak.games} games${weak.openingAccuracy != null ? ` with ${weak.openingAccuracy.toFixed(0)}% opening accuracy` : ''}. Drill the line in the Opening Explorer or switch to a system you know better.`,
    });
  }
  const strong = [...ins.openings].reverse().find((o) => o.games >= 3 && o.score >= 0.6);
  if (strong) {
    tips.push({
      kind: 'openings',
      severity: 'positive',
      title: `The ${strong.name} works for you`,
      text: `${(strong.score * 100).toFixed(0)}% score in ${strong.games} games as ${strong.color === 'w' ? 'White' : 'Black'}. Keep it in your repertoire.`,
    });
  }

  // Missed tactics.
  if (ins.counts.miss >= 2) {
    tips.push({
      kind: 'tactics',
      severity: ins.counts.miss / n >= 0.5 ? 'high' : 'medium',
      title: `${ins.counts.miss} missed chances to punish mistakes`,
      text: `About one every ${(n / ins.counts.miss).toFixed(1)} games, your opponent erred and you didn’t find the refutation. After every opponent move ask: “what did that move allow?” — look at checks, captures and loose pieces first.`,
    });
  }

  if (!tips.length) {
    tips.push({ kind: 'general', severity: 'medium', title: 'Analyse more games', text: 'Insights get sharper with more data — analyse at least 5–10 of your recent games.' });
  }
  const rank = { high: 0, medium: 1, positive: 2 };
  return tips.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
