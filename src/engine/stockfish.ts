/**
 * UCI controller for the Stockfish WASM engine running in a dedicated Web Worker.
 *
 * Uses the single-threaded "lite" build (stockfish-19-lite-single.js + .wasm served from
 * /public/stockfish), which works on any static host without COOP/COEP headers.
 *
 * Features:
 *  - Sequential command/job queue (searches never overlap).
 *  - Parses `info depth … score cp|mate … multipv … pv …` lines and `bestmove`.
 *  - Cancellation through AbortSignal (queued jobs are dropped, running searches are
 *    stopped and their stale `bestmove` is swallowed).
 *  - Progress callbacks (current depth / target depth + live PV lines).
 */

export interface EngineLine {
  multipv: number;
  depth: number;
  seldepth?: number;
  cp: number | null;
  mate: number | null;
  /** Bound type when the engine reports a fail-high/low; such lines are ignored. */
  bound?: 'lower' | 'upper';
  nodes?: number;
  nps?: number;
  pv: string[];
}

export interface SearchProgress {
  depth: number;
  targetDepth: number | null;
  /** Fraction 0..1 of the target depth reached (null for movetime searches). */
  fraction: number | null;
  lines: EngineLine[];
  nodes: number;
  nps: number;
}

export interface SearchOptions {
  depth?: number;
  movetime?: number;
  multiPV?: number;
  signal?: AbortSignal;
  onProgress?: (p: SearchProgress) => void;
}

export interface SearchResult {
  fen: string;
  bestmove: string | null;
  ponder: string | null;
  depth: number;
  /** Lines sorted by multipv (1 = best). Scores are from the side to move's perspective. */
  lines: EngineLine[];
}

export class EngineAbortError extends Error {
  constructor(message = 'Engine search aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

type SearchJob = {
  kind: 'search';
  fen: string;
  opts: SearchOptions;
  resolve: (r: SearchResult) => void;
  reject: (e: unknown) => void;
  aborted: boolean;
  lines: Map<number, EngineLine>;
  maxDepth: number;
  nodes: number;
  nps: number;
  cleanup?: () => void;
};

type SyncJob = {
  kind: 'sync';
  commands: string[];
  resolve: () => void;
  reject: (e: unknown) => void;
  aborted: boolean;
};

type Job = SearchJob | SyncJob;

export function parseInfoLine(line: string): EngineLine | null {
  if (!line.startsWith('info ') || !line.includes(' pv ')) return null;
  const tokens = line.split(/\s+/);
  const out: EngineLine = { multipv: 1, depth: 0, cp: null, mate: null, pv: [] };
  let hasScore = false;
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    switch (t) {
      case 'depth':
        out.depth = parseInt(tokens[++i], 10);
        break;
      case 'seldepth':
        out.seldepth = parseInt(tokens[++i], 10);
        break;
      case 'multipv':
        out.multipv = parseInt(tokens[++i], 10);
        break;
      case 'nodes':
        out.nodes = parseInt(tokens[++i], 10);
        break;
      case 'nps':
        out.nps = parseInt(tokens[++i], 10);
        break;
      case 'score': {
        const kind = tokens[++i];
        const val = parseInt(tokens[++i], 10);
        if (kind === 'cp') out.cp = val;
        else if (kind === 'mate') out.mate = val;
        hasScore = true;
        const next = tokens[i + 1];
        if (next === 'lowerbound' || next === 'upperbound') {
          out.bound = next === 'lowerbound' ? 'lower' : 'upper';
          i++;
        }
        break;
      }
      case 'pv':
        out.pv = tokens.slice(i + 1).filter(Boolean);
        i = tokens.length;
        break;
      default:
        break;
    }
  }
  if (!hasScore || out.pv.length === 0) return null;
  return out;
}

export function engineUrl(): string {
  const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const rel = `${base.endsWith('/') ? base : base + '/'}stockfish/stockfish-19-lite-single.js`;
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(rel, document.baseURI).href;
  }
  return rel;
}

export class StockfishEngine {
  private worker: Worker | null = null;
  private readyPromise: Promise<void> | null = null;
  private queue: Job[] = [];
  private current: Job | null = null;
  private currentMultiPV = 1;
  private pendingHandshake: ((line: string) => void) | null = null;
  private listeners = new Set<(line: string) => void>();
  private terminated = false;
  readonly name: string;
  engineId = 'Stockfish';

  private readonly url: string;
  private readonly hashMb: number;

  constructor(url: string = engineUrl(), name = 'engine', hashMb = 32) {
    this.url = url;
    this.hashMb = hashMb;
    this.name = name;
  }

  /** Lazily spawns the worker and performs the UCI handshake. */
  init(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(this.url);
      } catch (e) {
        reject(e);
        return;
      }
      this.worker = worker;
      const timeout = window.setTimeout(() => reject(new Error('Stockfish failed to start (timeout).')), 30000);
      worker.onerror = (ev) => {
        window.clearTimeout(timeout);
        reject(new Error(`Stockfish worker error: ${ev.message || 'failed to load engine'}`));
      };
      worker.onmessage = (ev: MessageEvent) => {
        const data = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
        for (const line of data.split('\n')) {
          const l = line.trim();
          if (l) this.handleLine(l);
        }
      };
      let stage: 'uci' | 'ready' = 'uci';
      this.pendingHandshake = (line) => {
        if (line.startsWith('id name ')) this.engineId = line.slice(8);
        if (stage === 'uci' && line === 'uciok') {
          stage = 'ready';
          this.post(`setoption name Hash value ${this.hashMb}`);
          this.post('setoption name MultiPV value 1');
          this.post('isready');
        } else if (stage === 'ready' && line === 'readyok') {
          window.clearTimeout(timeout);
          this.pendingHandshake = null;
          resolve();
          this.pump();
        }
      };
      this.post('uci');
    });
    this.readyPromise.catch(() => {
      this.readyPromise = null;
    });
    return this.readyPromise;
  }

  /** Subscribe to raw engine output (debugging / logging). */
  onLine(fn: (line: string) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get busy(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  get pending(): number {
    return this.queue.length + (this.current ? 1 : 0);
  }

  /** Queue a search. Resolves with the final MultiPV lines once `bestmove` arrives. */
  analyze(fen: string, opts: SearchOptions = {}): Promise<SearchResult> {
    return new Promise<SearchResult>((resolve, reject) => {
      if (this.terminated) {
        reject(new Error('Engine terminated'));
        return;
      }
      if (opts.signal?.aborted) {
        reject(new EngineAbortError());
        return;
      }
      const job: SearchJob = {
        kind: 'search',
        fen,
        opts,
        resolve,
        reject,
        aborted: false,
        lines: new Map(),
        maxDepth: 0,
        nodes: 0,
        nps: 0,
      };
      if (opts.signal) {
        const onAbort = () => this.abortJob(job);
        opts.signal.addEventListener('abort', onAbort, { once: true });
        job.cleanup = () => opts.signal?.removeEventListener('abort', onAbort);
      }
      this.queue.push(job);
      this.init().then(
        () => this.pump(),
        (e) => {
          this.queue = this.queue.filter((j) => j !== job);
          job.cleanup?.();
          reject(e);
        },
      );
    });
  }

  /** Resets engine state between games (`ucinewgame` + `isready`). */
  newGame(): Promise<void> {
    return this.sync(['ucinewgame']);
  }

  private sync(commands: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const job: SyncJob = { kind: 'sync', commands, resolve, reject, aborted: false };
      this.queue.push(job);
      this.init().then(() => this.pump(), reject);
    });
  }

  /** Stops the running search (if any) — its promise rejects with an AbortError. */
  stop(): void {
    if (this.current && this.current.kind === 'search') this.abortJob(this.current);
  }

  /** Cancels the running search and every queued job. */
  cancelAll(): void {
    const queued = this.queue;
    this.queue = [];
    for (const j of queued) {
      j.aborted = true;
      if (j.kind === 'search') j.cleanup?.();
      j.reject(new EngineAbortError());
    }
    this.stop();
  }

  terminate(): void {
    this.cancelAll();
    this.terminated = true;
    this.worker?.terminate();
    this.worker = null;
    this.readyPromise = null;
  }

  private abortJob(job: SearchJob) {
    if (job.aborted) return;
    job.aborted = true;
    job.cleanup?.();
    const idx = this.queue.indexOf(job);
    if (idx >= 0) {
      this.queue.splice(idx, 1);
      job.reject(new EngineAbortError());
      return;
    }
    if (this.current === job) {
      // The engine will reply with a (stale) bestmove which handleLine swallows.
      this.post('stop');
    }
  }

  private post(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private pump() {
    if (this.current || this.pendingHandshake || !this.worker) return;
    const job = this.queue.shift();
    if (!job) return;
    this.current = job;
    if (job.kind === 'sync') {
      for (const c of job.commands) this.post(c);
      this.post('isready');
      return;
    }
    const multiPV = Math.max(1, Math.min(5, job.opts.multiPV ?? 1));
    if (multiPV !== this.currentMultiPV) {
      this.post(`setoption name MultiPV value ${multiPV}`);
      this.currentMultiPV = multiPV;
    }
    this.post(`position fen ${job.fen}`);
    if (job.opts.movetime && !job.opts.depth) this.post(`go movetime ${job.opts.movetime}`);
    else if (job.opts.movetime) this.post(`go depth ${job.opts.depth} movetime ${job.opts.movetime}`);
    else this.post(`go depth ${job.opts.depth ?? 12}`);
  }

  private handleLine(line: string) {
    for (const l of this.listeners) l(line);
    if (this.pendingHandshake) {
      this.pendingHandshake(line);
      return;
    }
    const job = this.current;
    if (!job) return;

    if (job.kind === 'sync') {
      if (line === 'readyok') {
        this.current = null;
        job.resolve();
        this.pump();
      }
      return;
    }

    if (line.startsWith('info ')) {
      if (job.aborted) return;
      const info = parseInfoLine(line);
      if (!info || info.bound) return;
      job.lines.set(info.multipv, info);
      if (info.depth > job.maxDepth) job.maxDepth = info.depth;
      if (info.nodes) job.nodes = info.nodes;
      if (info.nps) job.nps = info.nps;
      if (job.opts.onProgress && info.multipv === 1) {
        const target = job.opts.depth ?? null;
        job.opts.onProgress({
          depth: info.depth,
          targetDepth: target,
          fraction: target ? Math.min(1, info.depth / target) : null,
          lines: sortedLines(job.lines),
          nodes: job.nodes,
          nps: job.nps,
        });
      }
      return;
    }

    if (line.startsWith('bestmove')) {
      this.current = null;
      job.cleanup?.();
      if (job.aborted) {
        job.reject(new EngineAbortError());
      } else {
        const parts = line.split(/\s+/);
        const best = parts[1] && parts[1] !== '(none)' ? parts[1] : null;
        const ponderIdx = parts.indexOf('ponder');
        const lines = sortedLines(job.lines);
        job.resolve({
          fen: job.fen,
          bestmove: best,
          ponder: ponderIdx > 0 ? parts[ponderIdx + 1] ?? null : null,
          depth: job.maxDepth,
          lines,
        });
      }
      this.pump();
    }
  }
}

function sortedLines(map: Map<number, EngineLine>): EngineLine[] {
  return [...map.values()].sort((a, b) => a.multipv - b.multipv);
}

// ---------------------------------------------------------------------------
// Shared engine instances. A dedicated worker is used for full-game review so that
// interactive features (retry mode, drills, live analysis) never wait behind it.
// ---------------------------------------------------------------------------
const instances = new Map<string, StockfishEngine>();

export function getEngine(slot: 'review' | 'interactive' = 'review'): StockfishEngine {
  let e = instances.get(slot);
  if (!e) {
    e = new StockfishEngine(engineUrl(), slot, slot === 'review' ? 32 : 16);
    instances.set(slot, e);
  }
  return e;
}
