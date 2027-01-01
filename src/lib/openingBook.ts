import { Chess } from 'chess.js';
import { OPENINGS, type OpeningLine } from '../data/openings.ts';

export interface OpeningInfo {
  eco: string;
  name: string;
}

/** Position key: piece placement + side to move + castling + en-passant (no move counters). */
export function positionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

interface BookIndex {
  /** Position key → opening whose line *ends* at this position (most specific). */
  exact: Map<string, OpeningInfo>;
  /** Position key → opening of the first line that passes through this position. */
  passing: Map<string, OpeningInfo>;
  /** SAN path (space-joined) → set of next SAN moves present in the book. */
  tree: Map<string, Map<string, number>>;
}

let index: BookIndex | null = null;

function buildIndex(): BookIndex {
  const exact = new Map<string, OpeningInfo>();
  const passing = new Map<string, OpeningInfo>();
  const tree = new Map<string, Map<string, number>>();
  const chess = new Chess();
  for (const line of OPENINGS as OpeningLine[]) {
    chess.reset();
    const sans = line.moves.split(/\s+/).filter(Boolean);
    const info = { eco: line.eco, name: line.name };
    let path = '';
    let ok = true;
    for (let i = 0; i < sans.length; i++) {
      let moved;
      try {
        moved = chess.move(sans[i]);
      } catch {
        ok = false;
        break;
      }
      const children = tree.get(path) ?? new Map<string, number>();
      children.set(moved.san, (children.get(moved.san) ?? 0) + 1);
      tree.set(path, children);
      path = path ? `${path} ${moved.san}` : moved.san;
      const key = positionKey(chess.fen());
      if (!passing.has(key)) passing.set(key, info);
      if (i === sans.length - 1) exact.set(key, info);
    }
    if (!ok && import.meta.env?.DEV) console.warn('Invalid opening line', line);
  }
  return { exact, passing, tree };
}

function getIndex(): BookIndex {
  if (!index) index = buildIndex();
  return index;
}

/** Returns the book opening for a position, or null if the position is not in the book. */
export function lookupPosition(fen: string): OpeningInfo | null {
  const idx = getIndex();
  const key = positionKey(fen);
  return idx.exact.get(key) ?? idx.passing.get(key) ?? null;
}

export function isBookPosition(fen: string): boolean {
  const idx = getIndex();
  const key = positionKey(fen);
  return idx.exact.has(key) || idx.passing.has(key);
}

/**
 * Walks a game's positions and returns the number of leading plies that stay in book,
 * together with the deepest named opening reached. Short excursions out of the book
 * (up to `maxGap` plies, e.g. transpositional move orders) are tolerated as long as the
 * game re-enters a known book position.
 */
export function detectOpening(fensAfterMoves: string[], maxGap = 3): { plies: number; opening: OpeningInfo | null } {
  let plies = 0;
  let opening: OpeningInfo | null = null;
  let gap = 0;
  for (let i = 0; i < fensAfterMoves.length && i < 40; i++) {
    const info = lookupPosition(fensAfterMoves[i]);
    if (!info) {
      if (++gap > maxGap) break;
      continue;
    }
    gap = 0;
    plies = i + 1;
    opening = info;
  }
  return { plies, opening };
}

/** Book continuations after a SAN move path (for the opening drill fallback). */
export function bookContinuations(sanPath: string[]): string[] {
  const children = getIndex().tree.get(sanPath.join(' '));
  return children ? [...children.keys()] : [];
}

/** Human-readable name derived from a Chess.com ECOUrl ("…/openings/Sicilian-Defense-Open-2...Nc6"). */
export function nameFromEcoUrl(url?: string): string | null {
  if (!url) return null;
  const m = url.match(/openings\/([^?#]+)/);
  if (!m) return null;
  let slug = decodeURIComponent(m[1]);
  // Cut off move sequences such as "-3.Nc3-Bg7-4.Nf3-Nc6" for a cleaner family name.
  slug = slug.replace(/-\d+\..*$/, '');
  return slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim() || null;
}

export function openingFamily(name: string): string {
  return name.split(':')[0].trim();
}
