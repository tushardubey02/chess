import { Chess } from 'chess.js';
import type { GameMeta, GameResult, TimeClass } from '../types.ts';
import { nameFromEcoUrl } from './openingBook.ts';

export interface ParsedMove {
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  color: 'w' | 'b';
  before: string;
  after: string;
  isCheck: boolean;
  isCapture: boolean;
}

export interface ParsedGame {
  headers: Record<string, string>;
  initialFen: string;
  moves: ParsedMove[];
  /** Seconds remaining after each move (aligned with moves), when [%clk] comments exist. */
  clocks: (number | undefined)[];
}

export function hashString(s: string): string {
  // FNV-1a 32-bit, rendered base36 — stable ids for pasted PGNs.
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Strips Chess.com's unicode/whitespace quirks so chess.js can parse the PGN. */
export function normalizePgn(pgn: string): string {
  return pgn
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/^\uFEFF/, '')
    .trim();
}

function parseClockValue(h: string, m: string, s: string): number {
  return parseInt(h, 10) * 3600 + parseInt(m, 10) * 60 + parseFloat(s);
}

export function parsePgn(rawPgn: string): ParsedGame {
  const pgn = normalizePgn(rawPgn);
  if (!pgn) throw new Error('PGN is empty.');
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
  } catch (e) {
    throw new Error(`Could not parse PGN: ${(e as Error).message}`);
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(chess.getHeaders())) {
    if (v != null) headers[k] = String(v);
  }
  const history = chess.history({ verbose: true });
  if (history.length === 0) throw new Error('PGN contains no moves.');
  const initialFen = history[0].before;
  const moves: ParsedMove[] = history.map((m) => ({
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ''),
    from: m.from,
    to: m.to,
    piece: m.piece,
    captured: m.captured,
    promotion: m.promotion,
    color: m.color,
    before: m.before,
    after: m.after,
    isCheck: m.san.includes('+') || m.san.includes('#'),
    isCapture: !!m.captured,
  }));

  // --- Clock extraction ([%clk h:mm:ss.s]) ---
  let clocks: (number | undefined)[] = moves.map(() => undefined);
  const body = pgn.replace(/^\s*\[[^\]]*\]\s*$/gm, '');
  const clkRe = /\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/g;
  const sequential: number[] = [];
  let mm: RegExpExecArray | null;
  while ((mm = clkRe.exec(body))) sequential.push(parseClockValue(mm[1], mm[2], mm[3]));
  if (sequential.length === moves.length) {
    clocks = sequential;
  } else if (sequential.length > 0) {
    // Fall back to per-position comment mapping.
    const byFen = new Map<string, string>();
    for (const c of chess.getComments()) byFen.set(c.fen, c.comment);
    clocks = moves.map((m) => {
      const c = byFen.get(m.after);
      const r = c?.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
      return r ? parseClockValue(r[1], r[2], r[3]) : undefined;
    });
  }
  return { headers, initialFen, moves, clocks };
}

export function parseTimeControl(tc?: string): { base: number; increment: number; daily: boolean } | null {
  if (!tc || tc === '-' || tc === '?') return null;
  if (tc.includes('/')) {
    const [, secs] = tc.split('/');
    return { base: parseInt(secs, 10) || 86400, increment: 0, daily: true };
  }
  const [b, i] = tc.split('+');
  const base = parseInt(b, 10);
  if (!Number.isFinite(base)) return null;
  return { base, increment: parseInt(i ?? '0', 10) || 0, daily: false };
}

export function timeClassFromTc(tc?: string): TimeClass {
  const p = parseTimeControl(tc);
  if (!p) return 'unknown';
  if (p.daily) return 'daily';
  const est = p.base + 40 * p.increment;
  if (est < 180) return 'bullet';
  if (est < 600) return 'blitz';
  if (est <= 3600) return 'rapid';
  return 'classical';
}

export function formatTimeControl(tc?: string): string {
  const p = parseTimeControl(tc);
  if (!p) return tc ?? '—';
  if (p.daily) return `${Math.round(p.base / 86400)} day${p.base >= 172800 ? 's' : ''}`;
  const mins = p.base >= 60 ? `${+(p.base / 60).toFixed(1)}` : `${p.base}s`;
  return p.increment ? `${mins}+${p.increment}` : `${mins} min`;
}

function normalizeResult(r?: string): GameResult {
  if (r === '1-0' || r === '0-1' || r === '1/2-1/2') return r;
  return '*';
}

function parseDate(h: Record<string, string>): number | undefined {
  const d = h.EndDate || h.UTCDate || h.Date;
  if (!d || d.includes('?')) return undefined;
  const t = h.EndTime || h.UTCTime || '00:00:00';
  const iso = `${d.replace(/\./g, '-')}T${t.length === 8 ? t : '00:00:00'}Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Builds game metadata from PGN headers (used for pasted PGNs and sample games). */
export function metaFromPgn(rawPgn: string, source: GameMeta['source'] = 'pgn'): { meta: GameMeta; parsed: ParsedGame } {
  const parsed = parsePgn(rawPgn);
  const h = parsed.headers;
  const id = `${source}-${hashString(normalizePgn(rawPgn))}`;
  const num = (v?: string) => {
    const n = v ? parseInt(v, 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const meta: GameMeta = {
    id,
    source,
    url: h.Link || (h.Site?.startsWith('http') ? h.Site : undefined),
    white: { username: h.White || 'White', rating: num(h.WhiteElo) },
    black: { username: h.Black || 'Black', rating: num(h.BlackElo) },
    result: normalizeResult(h.Result),
    timeClass: timeClassFromTc(h.TimeControl),
    timeControl: h.TimeControl,
    endTime: parseDate(h),
    eco: h.ECO,
    ecoUrl: h.ECOUrl,
    openingName: h.Opening || nameFromEcoUrl(h.ECOUrl) || undefined,
    termination: h.Termination,
    event: h.Event,
  };
  return { meta, parsed };
}
