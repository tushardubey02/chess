/**
 * Tiny promise-based IndexedDB wrapper. Persists analyzed games, stored PGNs and cached
 * Chess.com archives so reloads never re-run Stockfish or re-download immutable months.
 * Falls back to an in-memory map when IndexedDB is unavailable (e.g. private mode).
 */
import type { GameAnalysis, StoredGame } from '../types.ts';

const DB_NAME = 'chess-analyzer';
const DB_VERSION = 1;
export type StoreName = 'analyses' | 'games' | 'archives' | 'kv';

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, Map<string, unknown>>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      return resolve(null);
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of ['analyses', 'games', 'archives', 'kv'] as StoreName[]) {
        if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

function mem(store: StoreName) {
  let m = memory.get(store);
  if (!m) {
    m = new Map();
    memory.set(store, m);
  }
  return m;
}

function wrap<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function dbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return mem(store).get(key) as T | undefined;
  try {
    return (await wrap(db.transaction(store, 'readonly').objectStore(store).get(key))) as T | undefined;
  } catch {
    return mem(store).get(key) as T | undefined;
  }
}

export async function dbPut<T>(store: StoreName, key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) {
    mem(store).set(key, value);
    return;
  }
  try {
    await wrap(db.transaction(store, 'readwrite').objectStore(store).put(value, key));
  } catch (e) {
    // Quota exceeded or similar — keep it in memory for this session.
    console.warn('IndexedDB put failed', e);
    mem(store).set(key, value);
  }
}

export async function dbDelete(store: StoreName, key: string): Promise<void> {
  const db = await openDb();
  mem(store).delete(key);
  if (!db) return;
  try {
    await wrap(db.transaction(store, 'readwrite').objectStore(store).delete(key));
  } catch {
    /* ignore */
  }
}

export async function dbAll<T>(store: StoreName): Promise<T[]> {
  const db = await openDb();
  if (!db) return [...mem(store).values()] as T[];
  try {
    const vals = (await wrap(db.transaction(store, 'readonly').objectStore(store).getAll())) as T[];
    return [...vals, ...([...mem(store).values()] as T[])];
  } catch {
    return [...mem(store).values()] as T[];
  }
}

export async function dbClear(store: StoreName): Promise<void> {
  const db = await openDb();
  mem(store).clear();
  if (!db) return;
  try {
    await wrap(db.transaction(store, 'readwrite').objectStore(store).clear());
  } catch {
    /* ignore */
  }
}

// ---- Typed helpers -------------------------------------------------------

export const analysesDb = {
  get: (id: string) => dbGet<GameAnalysis>('analyses', id),
  put: (a: GameAnalysis) => dbPut('analyses', a.id, a),
  all: () => dbAll<GameAnalysis>('analyses'),
  delete: (id: string) => dbDelete('analyses', id),
  clear: () => dbClear('analyses'),
};

export const gamesDb = {
  get: (id: string) => dbGet<StoredGame>('games', id),
  put: (g: StoredGame) => dbPut('games', g.meta.id, g),
  all: () => dbAll<StoredGame>('games'),
};

// ---- localStorage settings ----------------------------------------------

export interface Settings {
  depth: number;
  batchDepth: number;
  sound: boolean;
  showArrows: boolean;
  showThreats: boolean;
  lastUsername: string;
}

const DEFAULT_SETTINGS: Settings = {
  depth: 12,
  batchDepth: 10,
  sound: true,
  showArrows: true,
  showThreats: false,
  lastUsername: '',
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem('chess-analyzer:settings');
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem('chess-analyzer:settings', JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
