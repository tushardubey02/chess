import type { Classification, Color, PositionEval } from '../types.ts';
import { PIECE_NAMES, PIECE_VALUES, pvFens } from './chessUtils.ts';

export interface ExplainInput {
  classification: Classification;
  color: Color;
  moveNumber: number;
  san: string;
  piece: string;
  to: string;
  captured?: string;
  fenBefore: string;
  fenAfter: string;
  before: PositionEval;
  after: PositionEval;
  winBefore: number;
  winAfter: number;
  loss: number;
  secondBestGap: number | null;
  materialSwing: number;
  bestSan: string | null;
  moverName: string;
  opponentName: string;
  opening?: string;
  prev?: { san: string; classification: Classification; moveNumber: number; color: Color };
}

export function moveLabel(moveNumber: number, color: Color, san: string): string {
  return `${moveNumber}${color === 'w' ? '.' : '...'}${san}`;
}

function evalWord(win: number): string {
  if (win >= 90) return 'completely winning';
  if (win >= 75) return 'clearly better';
  if (win >= 60) return 'slightly better';
  if (win > 40) return 'roughly equal';
  if (win > 25) return 'slightly worse';
  if (win > 10) return 'clearly worse';
  return 'losing';
}

interface MaterialEvent {
  piece: string;
  square: string;
  bySan: string;
  net: number;
}

/**
 * Plays a PV and reports the most valuable piece of `victim` captured early in the line
 * (only if the exchange is not balanced out within the line window).
 */
function biggestCapture(fen: string, pv: string[], victim: Color, plies = 6, alreadyWonByVictim = 0): MaterialEvent | null {
  const steps = pvFens(fen, pv, plies);
  let gained = 0; // material won from victim
  let lost = alreadyWonByVictim; // material victim won (incl. the move just played)
  let best: MaterialEvent | null = null;
  for (const s of steps) {
    if (!s.captured) continue;
    const v = PIECE_VALUES[s.captured];
    const square = s.uci.slice(2, 4);
    if (s.color !== victim) {
      gained += v;
      if (!best || v > PIECE_VALUES[best.piece]) best = { piece: s.captured, square, bySan: s.san, net: 0 };
    } else {
      lost += v;
    }
  }
  if (!best) return null;
  best.net = gained - lost;
  return best.net >= 2 ? best : null;
}

function mateIn(pos: PositionEval): number | null {
  const l = pos.lines[0];
  return l && l.mate !== null ? l.mate : null;
}

function lineText(pos: PositionEval, n = 4): string {
  const l = pos.lines[0];
  if (!l || l.pvSan.length === 0) return '';
  return l.pvSan.slice(0, n).join(' ');
}

export function explainMove(inp: ExplainInput): string {
  const label = moveLabel(inp.moveNumber, inp.color, inp.san);
  const bestLabel = inp.bestSan ? moveLabel(inp.moveNumber, inp.color, inp.bestSan) : null;
  const me = inp.moverName;
  const opp = inp.opponentName;
  const oppColor: Color = inp.color === 'w' ? 'b' : 'w';
  const afterPv = inp.after.lines[0]?.pv ?? [];
  const bestPv = inp.before.lines[0]?.pv ?? [];
  const after = evalWord(inp.winAfter);

  // What does the opponent win after the played move?
  const oppMate = mateIn(inp.after); // positive = opponent mates
  const lostEvent = biggestCapture(inp.fenAfter, afterPv, inp.color, 6, inp.captured ? PIECE_VALUES[inp.captured] : 0);
  // What would the best move have won?
  const bestMate = mateIn(inp.before); // positive = mover mates
  const bestGain = biggestCapture(inp.fenBefore, bestPv, oppColor);

  const consequence = (): string => {
    if (oppMate !== null && oppMate > 0) {
      const line = lineText(inp.after, Math.min(6, oppMate * 2));
      return `it allows ${opp} a forced mate in ${oppMate}${line ? ` (${line})` : ''}`;
    }
    if (lostEvent) {
      if (lostEvent.net >= PIECE_VALUES[lostEvent.piece] - 1) {
        return `it loses the ${PIECE_NAMES[lostEvent.piece]} on ${lostEvent.square} after ${lostEvent.bySan}`;
      }
      return `it drops material (about ${lostEvent.net} pawns' worth) after ${lostEvent.bySan}`;
    }
    const from = evalWord(inp.winBefore);
    const drop = Math.round(inp.loss);
    if (from === after) return `it gives away about ${drop}% winning chances (the position stays ${after}, but harder to play)`;
    return `the position goes from ${from} to ${after} (−${drop}% winning chances)`;
  };

  const gainText = (): string => {
    if (bestMate !== null && bestMate > 0) return `, which forces mate in ${bestMate}`;
    if (bestGain) {
      const decisive = bestGain.net >= 3 ? 'decisive material' : 'material';
      const what = bestGain.net >= PIECE_VALUES[bestGain.piece] - 1 ? ` (the ${PIECE_NAMES[bestGain.piece]} on ${bestGain.square})` : '';
      return `, which wins ${decisive}${what}`;
    }
    return ` and keeps a ${evalWord(inp.winBefore)} position`;
  };

  switch (inp.classification) {
    case 'book':
      return `${label} is a book move${inp.opening ? ` in the ${inp.opening}` : ''}. Theory is on ${me}'s side here.`;
    case 'brilliant': {
      const sac = lostEvent
        ? `the ${PIECE_NAMES[lostEvent.piece]}`
        : inp.materialSwing <= -2
          ? `${Math.abs(inp.materialSwing)} points of material`
          : `the ${PIECE_NAMES[inp.piece]} on ${inp.to}`;
      const mateNote = bestMate !== null && bestMate > 0 ? ` It leads to a forced mate in ${bestMate}.` : '';
      return `${label}!! Brilliant sacrifice — ${me} offers ${sac}, yet the engine confirms the position stays ${after}.${mateNote}`;
    }
    case 'great': {
      const second = inp.before.lines[1];
      const gap = inp.secondBestGap !== null ? Math.round(inp.secondBestGap) : null;
      if (inp.prev && (inp.prev.classification === 'mistake' || inp.prev.classification === 'blunder')) {
        return `${label}! Great find — ${me} immediately punishes ${moveLabel(inp.prev.moveNumber, inp.prev.color, inp.prev.san)} and is now ${after}.`;
      }
      return `${label}! The only good move — ${second ? `the next-best try ${second.san}` : 'every alternative'} would have thrown away about ${gap ?? 10}% winning chances. The position is ${after}.`;
    }
    case 'best':
      if (inp.after.terminal === 'checkmate') return `${label} — checkmate! ${me} wins the game.`;
      return `${label} is the best move. ${me} is ${after}.`;
    case 'excellent':
      return `${label} is excellent — almost as strong as the engine's top choice${bestLabel ? ` ${bestLabel}` : ''}. ${me} is ${after}.`;
    case 'good':
      return `${label} is a good move, though ${bestLabel ?? 'the engine move'} was a bit more precise. ${me} is ${after}.`;
    case 'inaccuracy':
      return `${label}?! is an inaccuracy — ${consequence()}. ${bestLabel ? `${bestLabel} was better${gainText()}.` : ''}`;
    case 'mistake':
      return `${label}? is a mistake — ${consequence()}. ${bestLabel ? `Better was ${bestLabel}${gainText()}.` : ''}`;
    case 'miss': {
      let oppErr = 'made an error';
      if (bestMate !== null && bestMate > 0) oppErr = 'walked into a forced mate';
      else if (bestGain && bestGain.net >= PIECE_VALUES[bestGain.piece] - 1) oppErr = `hung the ${PIECE_NAMES[bestGain.piece]} on ${bestGain.square}`;
      else if (bestGain) oppErr = 'allowed a tactic that wins material';
      const prevText = inp.prev ? ` with ${moveLabel(inp.prev.moveNumber, inp.prev.color, inp.prev.san)}` : '';
      return `Miss — ${opp} ${oppErr}${prevText}, but ${me} missed ${bestLabel ?? 'the punishing reply'}${gainText()}. After ${label} the position is only ${after}.`;
    }
    case 'blunder':
      return `${label}?? is a blunder — ${consequence()}. ${bestLabel ? `${bestLabel} was necessary${gainText()}.` : ''}`;
    default:
      return label;
  }
}
