/**
 * Opening repertoire aggregation: groups a player's games by the opening they reached
 * (detected with the built-in book, falling back to Chess.com's ECO metadata) and builds a
 * per-colour move tree used by the Opening Explorer and the Drill trainer.
 */
import { Chess } from 'chess.js';
import { userColor, userOutcome } from '../api/chesscom.ts';
import type { Color, GameAnalysis, StoredGame, TimeClass } from '../types.ts';
import { detectOpening, lookupPosition, openingFamily } from './openingBook.ts';

export const TREE_PLIES = 20;

export interface TreeNode {
  san: string;
  uci: string;
  fen: string;
  ply: number;
  count: number;
  wins: number;
  draws: number;
  losses: number;
  children: Map<string, TreeNode>;
}

export interface OpeningStat {
  key: string;
  name: string;
  family: string;
  eco: string;
  color: Color;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** (W + ½D) / N, 0–1. */
  score: number;
  avgAccuracy: number | null;
  gameIds: string[];
  lastPlayed: number;
  /** Most frequent move sequence that defines this opening (for drills). */
  line: string[];
  variations: { name: string; games: number; score: number }[];
}

export interface RepertoireGame {
  id: string;
  color: Color;
  outcome: 'win' | 'loss' | 'draw';
  timeClass: TimeClass;
  endTime: number;
  sans: string[];
  ucis: string[];
  fens: string[];
  openingName: string;
  family: string;
  eco: string;
  bookPlies: number;
  accuracy: number | null;
}

export interface Repertoire {
  games: RepertoireGame[];
  openings: Record<Color, OpeningStat[]>;
  trees: Record<Color, TreeNode>;
  best: Record<Color, OpeningStat | null>;
  worst: Record<Color, OpeningStat | null>;
  minGames: number;
}

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Extracts the first `max` SAN tokens from PGN movetext without a full PGN parse. */
export function pgnSans(pgn: string, max = TREE_PLIES): string[] {
  let body = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, ' ');
  body = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
  let prev: string;
  do {
    prev = body;
    body = body.replace(/\([^()]*\)/g, ' ');
  } while (body !== prev);
  body = body.replace(/\$\d+/g, ' ').replace(/\d+\.+/g, ' ');
  const out: string[] = [];
  for (const tok of body.split(/\s+/)) {
    if (!tok) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) break;
    out.push(tok.replace(/[!?]+$/, ''));
    if (out.length >= max) break;
  }
  return out;
}

function hasCustomStart(pgn: string): boolean {
  const m = pgn.match(/\[FEN\s+"([^"]+)"\]/);
  return !!m && m[1].trim() !== START_FEN;
}

function replay(sans: string[]): { sans: string[]; ucis: string[]; fens: string[] } {
  const chess = new Chess();
  const ok: string[] = [];
  const ucis: string[] = [];
  const fens: string[] = [];
  for (const s of sans) {
    try {
      const m = chess.move(s);
      ok.push(m.san);
      ucis.push(m.from + m.to + (m.promotion ?? ''));
      fens.push(chess.fen());
    } catch {
      break;
    }
  }
  return { sans: ok, ucis, fens };
}

function newNode(san: string, uci: string, fen: string, ply: number): TreeNode {
  return { san, uci, fen, ply, count: 0, wins: 0, draws: 0, losses: 0, children: new Map() };
}

function tally(n: { wins: number; draws: number; losses: number; count: number }, o: 'win' | 'loss' | 'draw') {
  n.count++;
  if (o === 'win') n.wins++;
  else if (o === 'loss') n.losses++;
  else n.draws++;
}

// Parsing is the expensive part; cache per game id + username.
const gameCache = new Map<string, RepertoireGame | null>();

function toRepertoireGame(g: StoredGame, username: string, analysis: GameAnalysis | undefined): RepertoireGame | null {
  const cacheKey = `${username.toLowerCase()}|${g.meta.id}|${analysis ? analysis.createdAt : 0}`;
  if (gameCache.has(cacheKey)) return gameCache.get(cacheKey)!;
  const color = userColor(g.meta, username);
  const outcome = userOutcome(g.meta, username);
  let res: RepertoireGame | null = null;
  if (color && outcome && !hasCustomStart(g.pgn)) {
    const { sans, ucis, fens } = replay(pgnSans(g.pgn));
    if (sans.length >= 2) {
      const det = detectOpening(fens);
      const book = det.opening ?? analysis?.opening ?? null;
      const name = book?.name ?? g.meta.openingName ?? 'Unknown Opening';
      const eco = book?.eco ?? g.meta.eco ?? '';
      const side = color === 'w' ? 'white' : 'black';
      const accuracy = analysis ? analysis[side].accuracy : (g.meta.chesscomAccuracy?.[side] ?? null);
      res = {
        id: g.meta.id,
        color,
        outcome,
        timeClass: g.meta.timeClass,
        endTime: g.meta.endTime ?? analysis?.createdAt ?? 0,
        sans,
        ucis,
        fens,
        openingName: name,
        family: openingFamily(name),
        eco,
        bookPlies: det.plies,
        accuracy,
      };
    }
  }
  gameCache.set(cacheKey, res);
  return res;
}

export interface RepertoireFilter {
  timeClass?: TimeClass | 'all';
}

export function buildRepertoire(
  games: StoredGame[],
  analyses: GameAnalysis[],
  username: string,
  filter: RepertoireFilter = {},
): Repertoire {
  const byId = new Map<string, StoredGame>();
  for (const g of games) byId.set(g.meta.id, g);
  const analysisById = new Map(analyses.map((a) => [a.id, a]));
  for (const a of analyses) if (!byId.has(a.id) && userColor(a.meta, username)) byId.set(a.id, { meta: a.meta, pgn: a.pgn });

  const rgames: RepertoireGame[] = [];
  for (const g of byId.values()) {
    if (filter.timeClass && filter.timeClass !== 'all' && g.meta.timeClass !== filter.timeClass) continue;
    const r = toRepertoireGame(g, username, analysisById.get(g.meta.id));
    if (r) rgames.push(r);
  }

  const trees: Record<Color, TreeNode> = { w: newNode('', '', START_FEN, 0), b: newNode('', '', START_FEN, 0) };
  const groups: Record<Color, Map<string, RepertoireGame[]>> = { w: new Map(), b: new Map() };

  for (const g of rgames) {
    let node = trees[g.color];
    tally(node, g.outcome);
    for (let i = 0; i < g.sans.length; i++) {
      let child = node.children.get(g.sans[i]);
      if (!child) {
        child = newNode(g.sans[i], g.ucis[i], g.fens[i], i + 1);
        node.children.set(g.sans[i], child);
      }
      tally(child, g.outcome);
      node = child;
    }
    const list = groups[g.color].get(g.family) ?? [];
    list.push(g);
    groups[g.color].set(g.family, list);
  }

  const openings: Record<Color, OpeningStat[]> = { w: [], b: [] };
  for (const color of ['w', 'b'] as Color[]) {
    for (const [family, list] of groups[color]) {
      const t = { wins: 0, draws: 0, losses: 0, count: 0 };
      let accSum = 0;
      let accN = 0;
      const lineCounts = new Map<string, number>();
      const varMap = new Map<string, { games: number; pts: number }>();
      const ecoCounts = new Map<string, number>();
      for (const g of list) {
        tally(t, g.outcome);
        if (g.accuracy != null) {
          accSum += g.accuracy;
          accN++;
        }
        const plies = Math.min(Math.max(g.bookPlies, 4), 12, g.sans.length);
        const key = g.sans.slice(0, plies).join(' ');
        lineCounts.set(key, (lineCounts.get(key) ?? 0) + 1);
        const v = varMap.get(g.openingName) ?? { games: 0, pts: 0 };
        v.games++;
        v.pts += g.outcome === 'win' ? 1 : g.outcome === 'draw' ? 0.5 : 0;
        varMap.set(g.openingName, v);
        if (g.eco) ecoCounts.set(g.eco, (ecoCounts.get(g.eco) ?? 0) + 1);
      }
      const line = [...lineCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0].split(' ') ?? [];
      const eco = [...ecoCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
      openings[color].push({
        key: `${color}:${family}`,
        name: family,
        family,
        eco,
        color,
        games: t.count,
        wins: t.wins,
        draws: t.draws,
        losses: t.losses,
        score: (t.wins + 0.5 * t.draws) / t.count,
        avgAccuracy: accN ? accSum / accN : null,
        gameIds: list.map((g) => g.id),
        lastPlayed: Math.max(...list.map((g) => g.endTime)),
        line,
        variations: [...varMap.entries()]
          .map(([name, v]) => ({ name, games: v.games, score: v.pts / v.games }))
          .sort((a, b) => b.games - a.games),
      });
    }
    openings[color].sort((a, b) => b.games - a.games || b.score - a.score);
  }

  const total = rgames.length;
  const minGames = total >= 60 ? 4 : total >= 20 ? 3 : 2;
  const pick = (color: Color, dir: 1 | -1): OpeningStat | null => {
    const eligible = openings[color].filter((o) => o.games >= minGames);
    if (!eligible.length) return null;
    return [...eligible].sort((a, b) => dir * (b.score - a.score) || b.games - a.games || dir * ((b.avgAccuracy ?? 0) - (a.avgAccuracy ?? 0)))[0];
  };
  const best = { w: pick('w', 1), b: pick('b', 1) };
  const worst = { w: pick('w', -1), b: pick('b', -1) };
  // When only one opening qualifies, report it as best or worst depending on its score — not both.
  for (const c of ['w', 'b'] as Color[]) {
    const b = best[c];
    if (b && worst[c]?.key === b.key) {
      if (b.score >= 0.5) worst[c] = null;
      else best[c] = null;
    }
  }

  return { games: rgames, openings, trees, best, worst, minGames };
}

/** Follows a SAN path in the tree; returns null when the path leaves the user's games. */
export function nodeAt(tree: TreeNode, path: string[]): TreeNode | null {
  let node: TreeNode | undefined = tree;
  for (const s of path) {
    node = node.children.get(s);
    if (!node) return null;
  }
  return node;
}

export function sortedChildren(node: TreeNode | null): TreeNode[] {
  if (!node) return [];
  return [...node.children.values()].sort((a, b) => b.count - a.count || b.wins - a.wins);
}

/** Book name of a position, if known. */
export function positionName(fen: string): string | null {
  const info = lookupPosition(fen);
  return info ? `${info.eco} · ${info.name}` : null;
}

/** "1.e4 e5 2.Nf3" style rendering of a SAN sequence starting at `startPly` (0 = White's first move). */
export function formatLine(sans: string[], startPly = 0): string {
  return sans
    .map((s, i) => {
      const ply = startPly + i;
      if (ply % 2 === 0) return `${ply / 2 + 1}.${s}`;
      return i === 0 ? `${Math.floor(ply / 2) + 1}...${s}` : s;
    })
    .join(' ');
}
