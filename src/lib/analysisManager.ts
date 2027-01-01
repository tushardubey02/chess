/**
 * Global analysis queue. Runs full-game reviews sequentially on the dedicated "review"
 * Stockfish worker, persists results to IndexedDB, and notifies subscribers. Jobs survive
 * view changes, so a user can browse while games are being analyzed. Interactive
 * ("priority") requests jump ahead of batch jobs, pausing and re-queuing them.
 */
import { getEngine } from '../engine/stockfish.ts';
import type { GameAnalysis, PositionEval, StoredGame } from '../types.ts';
import { analyzeGame, ANALYSIS_VERSION, type Evaluator } from './analyze.ts';
import { analysesDb, gamesDb } from './storage.ts';

export type JobState = 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export interface JobStatus {
  id: string;
  game: StoredGame;
  depth: number;
  state: JobState;
  progress: number;
  error?: string;
  priority: boolean;
  positions?: (PositionEval | undefined)[];
  startedAt?: number;
  /** Set when a batch job was pre-empted by a priority job and re-queued. */
  paused?: boolean;
}

type Listener = () => void;

const evaluator: Evaluator = async (fen, { depth, multiPV, signal, onDepth }) => {
  const res = await getEngine('review').analyze(fen, {
    depth,
    multiPV,
    signal,
    onProgress: (p) => onDepth?.(p.fraction ?? 0),
  });
  return { lines: res.lines, depth: res.depth };
};

export function isAnalysisFresh(a: GameAnalysis | undefined, depth: number): a is GameAnalysis {
  return !!a && a.version === ANALYSIS_VERSION && a.depth >= depth;
}

class AnalysisManager {
  private jobs = new Map<string, JobStatus>();
  private queue: string[] = [];
  private running: { id: string; controller: AbortController } | null = null;
  private listeners = new Set<Listener>();
  private doneListeners = new Set<(a: GameAnalysis) => void>();
  private version = 0;
  private emitScheduled = false;

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onDone(fn: (a: GameAnalysis) => void): () => void {
    this.doneListeners.add(fn);
    return () => this.doneListeners.delete(fn);
  }

  /** Snapshot version for useSyncExternalStore. */
  getVersion = (): number => this.version;

  get(id: string): JobStatus | undefined {
    return this.jobs.get(id);
  }

  list(): JobStatus[] {
    return [...this.jobs.values()];
  }

  get activeCount(): number {
    return this.queue.length + (this.running ? 1 : 0);
  }

  private emit(immediate = false) {
    if (immediate) {
      this.version++;
      for (const l of this.listeners) l();
      return;
    }
    if (this.emitScheduled) return;
    this.emitScheduled = true;
    setTimeout(() => {
      this.emitScheduled = false;
      this.version++;
      for (const l of this.listeners) l();
    }, 120);
  }

  /**
   * Queue a game for review. Returns the cached analysis immediately when a fresh one
   * (same logic version, >= depth) exists.
   */
  async enqueue(game: StoredGame, depth: number, opts: { priority?: boolean; force?: boolean } = {}): Promise<GameAnalysis | null> {
    const id = game.meta.id;
    if (!opts.force) {
      const cached = await analysesDb.get(id);
      if (isAnalysisFresh(cached, depth)) return cached;
    }
    const existing = this.jobs.get(id);
    if (existing && (existing.state === 'queued' || existing.state === 'running')) {
      if (existing.depth === depth) {
        if (opts.priority && existing.state === 'queued') {
          existing.priority = true;
          this.queue = [id, ...this.queue.filter((q) => q !== id)];
          this.preemptForPriority();
          this.emit(true);
        }
        return null;
      }
      this.cancel(id);
    }
    const job: JobStatus = { id, game, depth, state: 'queued', progress: 0, priority: !!opts.priority };
    this.jobs.set(id, job);
    if (opts.priority) {
      this.queue = [id, ...this.queue.filter((q) => q !== id)];
      this.preemptForPriority();
    } else {
      this.queue.push(id);
    }
    this.emit(true);
    void this.pump();
    return null;
  }

  /** If a batch job is running and a priority job is waiting, pause the batch job. */
  private preemptForPriority() {
    if (!this.running) return;
    const cur = this.jobs.get(this.running.id);
    if (cur && !cur.priority) {
      const pausedId = this.running.id;
      this.running.controller.abort();
      // Re-queue the paused batch job right after the priority job.
      const [first, ...rest] = this.queue;
      this.queue = [first, pausedId, ...rest.filter((q) => q !== pausedId)];
      cur.state = 'queued';
      cur.progress = 0;
      cur.positions = undefined;
      cur.paused = true;
    }
  }

  cancel(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.queue = this.queue.filter((q) => q !== id);
    if (this.running?.id === id) this.running.controller.abort();
    job.state = 'cancelled';
    this.emit(true);
  }

  cancelAll() {
    for (const id of [...this.queue]) this.cancel(id);
    if (this.running) this.cancel(this.running.id);
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const id = this.queue.shift();
    if (!id) return;
    const job = this.jobs.get(id);
    if (!job || job.state === 'cancelled') return this.pump();
    const controller = new AbortController();
    this.running = { id, controller };
    job.state = 'running';
    job.progress = 0;
    job.error = undefined;
    job.startedAt = Date.now();
    job.paused = false;
    this.emit(true);
    try {
      await getEngine('review').newGame();
      await gamesDb.put(job.game);
      const analysis = await analyzeGame(job.game.meta, job.game.pgn, {
        depth: job.depth,
        evaluator,
        signal: controller.signal,
        onProgress: (p) => {
          job.progress = p.fraction;
          job.positions = p.positions;
          this.emit();
        },
      });
      await analysesDb.put(analysis);
      job.state = 'done';
      job.progress = 1;
      job.positions = undefined;
      for (const l of this.doneListeners) l(analysis);
    } catch (e) {
      const err = e as Error;
      const paused = job.paused;
      if (err.name === 'AbortError') {
        if (!paused) job.state = 'cancelled';
      } else {
        console.error('Analysis failed', e);
        job.state = 'error';
        job.error = err.message || 'Analysis failed';
      }
    } finally {
      this.running = null;
      this.emit(true);
      void this.pump();
    }
  }
}

export const analysisManager = new AnalysisManager();
