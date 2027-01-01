/**
 * Chess.com Published-Data API client (https://api.chess.com/pub, read-only, no key).
 *
 * - Requests are serialized (Chess.com rate-limits parallel requests with HTTP 429) and
 *   retried with exponential backoff on 429 / 5xx.
 * - Browsers do not allow overriding the User-Agent header (and Chess.com's CORS preflight
 *   only allows "Origin"), so the browser's own UA is sent. When this module runs outside a
 *   browser (Node scripts) a descriptive User-Agent is attached.
 * - Monthly archives are cached in IndexedDB: past months are immutable and cached forever,
 *   the current month is refreshed after a short TTL.
 */
import type { ChessComProfile, ChessComStats, GameMeta, GameResult, RatingRecord, StoredGame, TimeClass } from '../types.ts';
import { dbGet, dbPut } from '../lib/storage.ts';
import { nameFromEcoUrl } from '../lib/openingBook.ts';

const BASE = 'https://api.chess.com/pub';
const USER_AGENT = 'ChessAnalyzerCoach/1.0 (client-side game review; https://github.com/tushardubey02/chess)';
const CURRENT_MONTH_TTL = 60 * 1000;
const PROFILE_TTL = 2 * 60 * 1000;

export class ChessComError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ChessComError';
    this.status = status;
  }
}

let chain: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(path: string, opts: { signal?: AbortSignal; noCache?: boolean } = {}): Promise<T> {
  return serialize(async () => {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (typeof window === 'undefined') headers['User-Agent'] = USER_AGENT;
    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await fetch(`${BASE}${path}`, {
          headers,
          signal: opts.signal,
          cache: opts.noCache ? 'no-store' : 'default',
        });
      } catch (e) {
        if ((e as Error).name === 'AbortError') throw e;
        if (attempt++ < 2) {
          await sleep(800 * attempt);
          continue;
        }
        throw new ChessComError('Network error — could not reach Chess.com. Check your connection.', 0);
      }
      if (res.ok) return (await res.json()) as T;
      if (res.status === 404) throw new ChessComError('Not found on Chess.com (check the username).', 404);
      if (res.status === 410) throw new ChessComError('This Chess.com resource is no longer available.', 410);
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        const retryAfter = parseInt(res.headers.get('Retry-After') ?? '', 10);
        await sleep(Number.isFinite(retryAfter) ? retryAfter * 1000 : 1000 * 2 ** attempt);
        attempt++;
        continue;
      }
      if (res.status === 429) throw new ChessComError('Chess.com is rate-limiting requests. Please wait a minute and try again.', 429);
      throw new ChessComError(`Chess.com request failed (HTTP ${res.status}).`, res.status);
    }
  });
}

async function cached<T>(key: string, ttl: number | null, fetcher: () => Promise<T>, force = false): Promise<T> {
  if (!force) {
    const hit = await dbGet<{ at: number; data: T }>('archives', key);
    if (hit && (ttl === null || Date.now() - hit.at < ttl)) return hit.data;
  }
  const data = await fetcher();
  await dbPut('archives', key, { at: Date.now(), data });
  return data;
}

// ---- Raw API shapes -------------------------------------------------------

interface RawPlayer {
  username: string;
  rating?: number;
  result?: string;
}

export interface RawGame {
  url: string;
  pgn?: string;
  time_control: string;
  end_time: number;
  rated?: boolean;
  accuracies?: { white: number; black: number };
  uuid?: string;
  initial_setup?: string;
  fen?: string;
  time_class: string;
  rules: string;
  white: RawPlayer;
  black: RawPlayer;
  eco?: string;
}

// ---- Public API -------------------------------------------------------------

export async function fetchProfile(username: string, force = false): Promise<ChessComProfile> {
  const u = username.trim().toLowerCase();
  return cached(`profile:${u}`, PROFILE_TTL, async () => {
    const raw = await getJson<Record<string, unknown>>(`/player/${encodeURIComponent(u)}`, { noCache: force });
    return {
      username: String(raw.username ?? u),
      name: raw.name as string | undefined,
      avatar: raw.avatar as string | undefined,
      title: raw.title as string | undefined,
      joined: raw.joined as number | undefined,
      last_online: raw.last_online as number | undefined,
      status: raw.status as string | undefined,
      country: typeof raw.country === 'string' ? (raw.country as string).split('/').pop() : undefined,
      url: raw.url as string | undefined,
      followers: raw.followers as number | undefined,
      league: raw.league as string | undefined,
    };
  }, force);
}

export async function fetchStats(username: string, force = false): Promise<ChessComStats> {
  const u = username.trim().toLowerCase();
  return cached(`stats:${u}`, PROFILE_TTL, async () => {
    const raw = await getJson<Record<string, { last?: { rating: number }; best?: { rating: number }; record?: { win: number; loss: number; draw: number } }>>(
      `/player/${encodeURIComponent(u)}/stats`,
      { noCache: force },
    );
    const pick = (k: string): RatingRecord | undefined => {
      const s = raw[k];
      if (!s) return undefined;
      return {
        rating: s.last?.rating ?? null,
        best: s.best?.rating ?? null,
        win: s.record?.win ?? 0,
        loss: s.record?.loss ?? 0,
        draw: s.record?.draw ?? 0,
      };
    };
    const out: ChessComStats = {};
    const map = { rapid: 'chess_rapid', blitz: 'chess_blitz', bullet: 'chess_bullet', daily: 'chess_daily' } as const;
    for (const [k, v] of Object.entries(map)) {
      const r = pick(v);
      if (r) out[k as keyof ChessComStats] = r;
    }
    return out;
  }, force);
}

function currentUtcMonthUrl(usernameLower: string): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${BASE}/player/${encodeURIComponent(usernameLower)}/games/${yyyy}/${mm}`;
}

export async function fetchArchiveList(username: string, force = false): Promise<string[]> {
  const u = username.trim().toLowerCase();
  const list = await cached(`archives:${u}`, CURRENT_MONTH_TTL, async () => {
    const raw = await getJson<{ archives: string[] }>(`/player/${encodeURIComponent(u)}/games/archives`, { noCache: force });
    return raw.archives ?? [];
  }, force);
  // Chess.com caches /games/archives on Cloudflare for up to 12 hours, so on the 1st of a
  // new month it often omits the current month even when /games/YYYY/MM already has games.
  const curUrl = currentUtcMonthUrl(u);
  const hasCur = list.some((x) => x.toLowerCase() === curUrl.toLowerCase());
  return hasCur ? list : [...list, curUrl];
}

function isMutableMonth(url: string): boolean {
  const m = url.match(/(\d{4})\/(\d{2})$/);
  if (!m) return true;
  const ym = parseInt(m[1], 10) * 12 + (parseInt(m[2], 10) - 1);
  const now = new Date();
  const curYm = now.getUTCFullYear() * 12 + now.getUTCMonth();
  // Keep both the current and immediately preceding UTC month mutable across month rollovers.
  return ym >= curYm - 1;
}

/** Loads one monthly archive (`…/games/YYYY/MM`). */
export async function fetchArchive(archiveUrl: string, force = false): Promise<RawGame[]> {
  const path = archiveUrl.replace(BASE, '');
  return cached(`archive:${path.toLowerCase()}`, isMutableMonth(archiveUrl) ? CURRENT_MONTH_TTL : null, async () => {
    try {
      const raw = await getJson<{ games: RawGame[] }>(path, { noCache: force });
      return raw.games ?? [];
    } catch (e) {
      if (e instanceof ChessComError && e.status === 404 && isMutableMonth(archiveUrl)) {
        return [];
      }
      throw e;
    }
  }, force);
}

const LOSS_CODES = new Set(['checkmated', 'resigned', 'timeout', 'abandoned', 'lose', 'kingofthehill', 'threecheck', 'bughousepartnerlose']);
const DRAW_CODES = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function resultFromRaw(g: RawGame): GameResult {
  if (g.white.result === 'win') return '1-0';
  if (g.black.result === 'win') return '0-1';
  if (DRAW_CODES.has(g.white.result ?? '') || DRAW_CODES.has(g.black.result ?? '')) return '1/2-1/2';
  if (LOSS_CODES.has(g.white.result ?? '')) return '0-1';
  if (LOSS_CODES.has(g.black.result ?? '')) return '1-0';
  return '*';
}

function pgnHeader(pgn: string | undefined, key: string): string | undefined {
  return pgn?.match(new RegExp(`\\[${key} "([^"]*)"\\]`))?.[1];
}

export function rawToStored(g: RawGame): StoredGame | null {
  if (!g.pgn || g.rules !== 'chess') return null;
  const id = `cc-${g.uuid ?? g.url.split('/').pop()}`;
  const ecoUrl = g.eco ?? pgnHeader(g.pgn, 'ECOUrl');
  const meta: GameMeta = {
    id,
    source: 'chesscom',
    url: g.url,
    white: { username: g.white.username, rating: g.white.rating, resultCode: g.white.result },
    black: { username: g.black.username, rating: g.black.rating, resultCode: g.black.result },
    result: resultFromRaw(g),
    timeClass: (['bullet', 'blitz', 'rapid', 'daily'].includes(g.time_class) ? g.time_class : 'unknown') as TimeClass,
    timeControl: g.time_control,
    endTime: g.end_time * 1000,
    eco: pgnHeader(g.pgn, 'ECO'),
    ecoUrl,
    openingName: nameFromEcoUrl(ecoUrl) ?? undefined,
    termination: pgnHeader(g.pgn, 'Termination'),
    rated: g.rated,
    chesscomAccuracy: g.accuracies,
    event: pgnHeader(g.pgn, 'Event'),
  };
  return { meta, pgn: g.pgn };
}

/**
 * Loads finished standard-chess games from the most recent `months` archives (newest first).
 * `offset` skips that many of the newest archives (for "load more").
 */
export async function fetchRecentGames(
  username: string,
  months = 2,
  offset = 0,
  onProgress?: (loaded: number, total: number) => void,
  force = false,
): Promise<{ games: StoredGame[]; archivesTotal: number; archivesLoaded: number }> {
  const list = await fetchArchiveList(username, force);
  const newestFirst = [...list].reverse();
  let targetCount = months;
  const games: StoredGame[] = [];
  let loaded = 0;
  for (let idx = offset; idx < newestFirst.length && loaded < targetCount; idx++) {
    const url = newestFirst[idx];
    onProgress?.(loaded, targetCount);
    const shouldForce = force && (idx < 2 || isMutableMonth(url));
    const raw = await fetchArchive(url, shouldForce);
    let addedThisMonth = 0;
    for (const g of raw) {
      const s = rawToStored(g);
      if (s) {
        games.push(s);
        addedThisMonth++;
      }
    }
    loaded++;
    // Early in a new month (e.g. Jan 1) the current month archive has 0 or a handful of games;
    // pull one extra archive so the initial view still includes ~2 full months of games.
    if (offset === 0 && idx === 0 && addedThisMonth < 5 && targetCount === months && newestFirst.length > months) {
      targetCount = months + 1;
    }
  }
  onProgress?.(loaded, loaded);
  games.sort((a, b) => (b.meta.endTime ?? 0) - (a.meta.endTime ?? 0));
  return { games, archivesTotal: list.length, archivesLoaded: offset + loaded };
}

/** Result from a given user's perspective. */
export function userOutcome(meta: GameMeta, username: string): 'win' | 'loss' | 'draw' | null {
  const u = username.toLowerCase();
  const isWhite = meta.white.username.toLowerCase() === u;
  const isBlack = meta.black.username.toLowerCase() === u;
  if (!isWhite && !isBlack) return null;
  if (meta.result === '1/2-1/2') return 'draw';
  if (meta.result === '*') return null;
  const whiteWon = meta.result === '1-0';
  return (isWhite && whiteWon) || (isBlack && !whiteWon) ? 'win' : 'loss';
}

export function userColor(meta: GameMeta, username: string): 'w' | 'b' | null {
  const u = username.toLowerCase();
  if (!u) return null;
  if (meta.white.username.toLowerCase() === u) return 'w';
  if (meta.black.username.toLowerCase() === u) return 'b';
  return null;
}
