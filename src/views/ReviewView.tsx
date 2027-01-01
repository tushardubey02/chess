import {
  ArrowLeft,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  ChevronsRight,
  ExternalLink,
  Eye,
  EyeOff,
  FlipVertical2,
  Lightbulb,
  ListOrdered,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Target,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { userColor } from '../api/chesscom.ts';
import { ARROW_COLORS, Board, type BoardArrow } from '../components/Board.tsx';
import { ClassIcon, ClassPill, CLASS_META } from '../components/ClassBadge.tsx';
import { EvalBar } from '../components/EvalBar.tsx';
import { EvalGraph, type GraphMove } from '../components/EvalGraph.tsx';
import { MoveList } from '../components/MoveList.tsx';
import { PlayerStrip } from '../components/PlayerStrip.tsx';
import { SummaryCard } from '../components/review/SummaryCard.tsx';
import { EmptyState, ProgressBar, Spinner } from '../components/ui.tsx';
import { analysisManager } from '../lib/analysisManager.ts';
import { ANALYSIS_VERSION } from '../lib/analyze.ts';
import { pvFens, uciToMove } from '../lib/chessUtils.ts';
import { formatEval } from '../lib/metrics.ts';
import { lookupPosition } from '../lib/openingBook.ts';
import { parsePgn, type ParsedGame } from '../lib/pgn.ts';
import { playSound, soundForSan } from '../lib/sound.ts';
import { analysesDb } from '../lib/storage.ts';
import { gradeMove, type TriedMoveResult } from '../lib/tryMove.ts';
import { useLayout } from '../lib/useMediaQuery.ts';
import { navigate, useAnalysisQueue, useApp } from '../state/AppContext.tsx';
import type { Classification, GameAnalysis, MoveAnalysis, PositionEval, StoredGame } from '../types.ts';

const RETRY_CLASSES: Classification[] = ['miss', 'blunder', 'mistake'];
const KEY_MOVE_CLASSES = new Set<Classification>(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder']);

function isKeyMove(m: MoveAnalysis, idx: number, all: MoveAnalysis[]): boolean {
  if (KEY_MOVE_CLASSES.has(m.classification)) return true;
  if (m.classification === 'book' && all[idx + 1]?.classification !== 'book') return true;
  if (idx === all.length - 1) return true;
  return false;
}

interface Preview {
  steps: { fen: string; uci: string; san: string }[];
  startFen: string;
  index: number; // -1 = start position
  playing: boolean;
  title: string;
}

interface RetryState {
  moveIndex: number;
  fen: string;
  status: 'waiting' | 'thinking' | 'result' | 'revealed';
  result?: TriedMoveResult;
  error?: string;
}

type PanelTab = 'coach' | 'moves' | 'summary';

export function ReviewView({ id, initialPly }: { id: string; initialPly?: number }) {
  const app = useApp();
  const layout = useLayout();
  const queue = useAnalysisQueue();
  const [game, setGame] = useState<StoredGame | null>(null);
  const [parsed, setParsed] = useState<ParsedGame | null>(null);
  const [analysis, setAnalysis] = useState<GameAnalysis | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [ply, setPly] = useState(0);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [retry, setRetry] = useState<RetryState | null>(null);
  const [walk, setWalk] = useState<{ target: number; stepMs: number } | null>(null);
  const [tab, setTab] = useState<PanelTab>('coach');
  const [depthChoice, setDepthChoice] = useState(app.settings.depth);
  const retryAbort = useRef<AbortController | null>(null);

  const job = queue.get(id);

  // ---- Load game + cached analysis --------------------------------------
  useEffect(() => {
    let cancelled = false;
    setAnalysis(null);
    setGame(null);
    setParsed(null);
    setLoadError(null);
    setPreview(null);
    setRetry(null);
    setWalk(null);
    (async () => {
      const cached = await analysesDb.get(id);
      const g = cached ? { meta: cached.meta, pgn: cached.pgn } : await app.findGame(id);
      if (cancelled) return;
      if (!g) {
        setLoadError('Game not found. It may have been deleted, or the link is from another device.');
        return;
      }
      setGame(g);
      try {
        const p = parsePgn(g.pgn);
        setParsed(p);
        setPly(initialPly !== undefined ? Math.min(initialPly, p.moves.length) : 0);
      } catch (e) {
        setLoadError((e as Error).message);
        return;
      }
      const me = userColor(g.meta, app.username);
      setOrientation(me === 'b' ? 'black' : 'white');
      if (cached && cached.version === ANALYSIS_VERSION) {
        setAnalysis(cached);
        setDepthChoice(Math.max(cached.depth, app.settings.depth));
      } else {
        const res = await analysisManager.enqueue(g, app.settings.depth, { priority: true, force: !!cached });
        if (!cancelled && res) setAnalysis(res);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Pick up finished jobs.
  useEffect(
    () =>
      analysisManager.onDone((a) => {
        if (a.id === id) setAnalysis(a);
      }),
    [id],
  );

  const totalPlies = parsed?.moves.length ?? 0;
  const moves: MoveAnalysis[] = analysis?.moves ?? [];
  const positions: (PositionEval | undefined)[] = analysis?.positions ?? job?.positions ?? (parsed ? new Array(totalPlies + 1).fill(undefined) : []);
  const currentMove = ply > 0 ? moves[ply - 1] : undefined;
  const rawMove = ply > 0 ? parsed?.moves[ply - 1] : undefined;
  const meColor = game ? userColor(game.meta, app.username) : null;

  const baseFen = parsed ? (ply === 0 ? parsed.initialFen : parsed.moves[ply - 1].after) : 'start';

  const isWalking = walk !== null && ply < walk.target;

  // ---- Navigation ---------------------------------------------------------
  const goTo = useCallback(
    (p: number, withSound = true) => {
      if (!parsed) return;
      const next = Math.max(0, Math.min(parsed.moves.length, p));
      setWalk(null);
      setPreview(null);
      setRetry(null);
      setPly((prev) => {
        if (withSound && app.settings.sound && next !== prev && next > 0) {
          playSound(soundForSan(parsed.moves[next - 1].san, next === parsed.moves.length));
        }
        return next;
      });
    },
    [parsed, app.settings.sound],
  );

  const stepPreview = useCallback((delta: number) => {
    setPreview((pv) => (pv ? { ...pv, playing: false, index: Math.max(-1, Math.min(pv.steps.length - 1, pv.index + delta)) } : pv));
  }, []);

  const step = useCallback(
    (delta: number) => {
      if (preview) stepPreview(delta);
      else goTo(ply + delta);
    },
    [preview, stepPreview, goTo, ply],
  );

  const nextKeyPly = useMemo(() => {
    if (!moves.length) return Math.min(totalPlies, ply + 1);
    for (let i = 0; i < moves.length; i++) {
      if (moves[i].ply > ply && isKeyMove(moves[i], i, moves)) return moves[i].ply;
    }
    return totalPlies;
  }, [moves, ply, totalPlies]);

  const goNextKeyMove = useCallback(() => {
    if (preview) {
      stepPreview(1);
      return;
    }
    // Tapping Next again while already walking finishes the skip immediately without overshooting.
    if (walk && ply < walk.target) {
      goTo(walk.target, true);
      return;
    }
    if (!parsed || !moves.length) {
      step(1);
      return;
    }
    const target = nextKeyPly;
    if (target <= ply) return;
    const dist = target - ply;
    if (dist === 1) {
      goTo(target, true);
      return;
    }
    const stepMs = Math.max(125, Math.min(230, Math.round(2400 / dist)));
    setPreview(null);
    setRetry(null);
    setWalk({ target, stepMs });
    setPly((prev) => {
      const next = Math.min(parsed.moves.length, prev + 1);
      if (app.settings.sound && next > prev) {
        playSound(soundForSan(parsed.moves[next - 1].san, next === parsed.moves.length));
      }
      return next;
    });
  }, [preview, stepPreview, walk, ply, goTo, parsed, moves.length, step, nextKeyPly, app.settings.sound]);

  // Step through intermediate moves sequentially until arriving at walk.target.
  useEffect(() => {
    if (!walk || !parsed) return;
    if (ply >= walk.target) {
      setWalk(null);
      return;
    }
    const t = window.setTimeout(() => {
      setPly((prev) => {
        if (prev >= walk.target) return prev;
        const next = Math.min(parsed.moves.length, prev + 1);
        if (app.settings.sound && next > prev) {
          playSound(soundForSan(parsed.moves[next - 1].san, next === parsed.moves.length));
        }
        return next;
      });
    }, walk.stepMs);
    return () => window.clearTimeout(t);
  }, [walk, ply, parsed, app.settings.sound]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight' && e.shiftKey) goNextKeyMove();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === ' ' && t?.tagName !== 'BUTTON' && t?.tagName !== 'A') goNextKeyMove();
      else if (e.key === 'Home' || e.key === 'ArrowUp') goTo(0, false);
      else if (e.key === 'End' || e.key === 'ArrowDown') goTo(totalPlies, false);
      else if (e.key === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'));
      else if (e.key === 'Escape') {
        setWalk(null);
        setPreview(null);
        setRetry(null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, goNextKeyMove, goTo, totalPlies]);

  // ---- Best-line preview autoplay --------------------------------------
  useEffect(() => {
    if (!preview?.playing) return;
    const t = window.setTimeout(() => {
      setPreview((pv) => {
        if (!pv) return pv;
        const next = pv.index + 1;
        if (next >= pv.steps.length) return { ...pv, playing: false };
        if (app.settings.sound) playSound(soundForSan(pv.steps[next].san));
        return { ...pv, index: next };
      });
    }, preview.index < 0 ? 450 : 900);
    return () => window.clearTimeout(t);
  }, [preview, app.settings.sound]);

  const showBestLine = () => {
    if (!analysis) return;
    let startFen: string;
    let pv: string[];
    let title: string;
    if (currentMove && currentMove.classification !== 'best' && currentMove.classification !== 'book' && currentMove.bestUci) {
      startFen = currentMove.fenBefore;
      pv = analysis.positions[ply - 1]?.lines[0]?.pv ?? [];
      title = `Best line instead of ${currentMove.san}`;
    } else {
      startFen = analysis.positions[ply]?.fen ?? baseFen;
      pv = analysis.positions[ply]?.lines[0]?.pv ?? [];
      title = 'Engine line from here';
    }
    const steps = pvFens(startFen, pv, 10);
    if (!steps.length) return;
    setWalk(null);
    setRetry(null);
    setPreview({ steps, startFen, index: -1, playing: true, title });
  };

  // ---- Retry mistakes ------------------------------------------------------
  const retryCandidates = useMemo(() => {
    const side = meColor;
    return moves.filter((m) => RETRY_CLASSES.includes(m.classification) && (!side || m.color === side));
  }, [moves, meColor]);

  const startRetry = (moveIndex: number) => {
    const m = moves[moveIndex];
    if (!m) return;
    retryAbort.current?.abort();
    setWalk(null);
    setPreview(null);
    setPly(m.ply - 1);
    setOrientation(m.color === 'w' ? 'white' : 'black');
    setRetry({ moveIndex, fen: m.fenBefore, status: 'waiting' });
    if (!layout.sideBySide) setTab('coach');
    // Stacked layouts: the user may have scrolled down to the panel — bring the board back into view.
    if (!layout.sideBySide && !layout.isLandscapePhone) {
      requestAnimationFrame(() => document.querySelector('.review-board-col')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  };

  const nextRetry = (dir: 1 | -1 = 1) => {
    if (!retryCandidates.length) return;
    const curPly = retry ? moves[retry.moveIndex].ply : ply;
    const list = dir === 1 ? retryCandidates : [...retryCandidates].reverse();
    const target = list.find((m) => (dir === 1 ? m.ply > curPly : m.ply < curPly)) ?? list[0];
    startRetry(target.ply - 1);
  };

  const onRetryMove = (from: string, to: string, promotion?: string): boolean => {
    if (!retry || retry.status === 'thinking' || !analysis) return false;
    const m = moves[retry.moveIndex];
    const before = analysis.positions[m.ply - 1];
    const ctrl = new AbortController();
    retryAbort.current?.abort();
    retryAbort.current = ctrl;
    let quickFen: string | null = null;
    try {
      // Validate synchronously so illegal drops snap back.
      quickFen = pvFens(m.fenBefore, [from + to + (promotion ?? '')], 1)[0]?.fen ?? null;
    } catch {
      quickFen = null;
    }
    if (!quickFen) return false;
    setRetry({ ...retry, fen: quickFen, status: 'thinking', result: undefined, error: undefined });
    gradeMove(m.fenBefore, { from, to, promotion }, before, 14, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setRetry((r) => (r && r.moveIndex === retry.moveIndex ? { ...r, status: 'result', result: res } : r));
        if (app.settings.sound) playSound(['best', 'excellent', 'good'].includes(res.classification) ? 'success' : 'error');
      })
      .catch((e: Error) => {
        if (e.name === 'AbortError') return;
        setRetry((r) => (r ? { ...r, status: 'waiting', fen: m.fenBefore, error: e.message } : r));
      });
    return true;
  };

  // ---- Board decorations --------------------------------------------------
  let boardFen = baseFen;
  let arrows: BoardArrow[] = [];
  let lastMove: { from: string; to: string } | null = rawMove ? { from: rawMove.from, to: rawMove.to } : null;
  let badge: { square: string; cls: Classification } | null = !isWalking && currentMove ? { square: currentMove.to, cls: currentMove.classification } : null;
  let lastMoveColor = !isWalking && currentMove ? `${CLASS_META[currentMove.classification].color}80` : undefined;
  let movableColor: 'w' | 'b' | null = null;

  if (preview) {
    const s = preview.index >= 0 ? preview.steps[preview.index] : null;
    boardFen = s ? s.fen : preview.startFen;
    lastMove = s ? uciToMove(s.uci) : null;
    lastMoveColor = 'rgba(92, 139, 176, 0.45)';
    badge = null;
    const nxt = preview.steps[preview.index + 1];
    if (nxt) {
      const mv = uciToMove(nxt.uci);
      arrows = [{ from: mv.from, to: mv.to, color: ARROW_COLORS.line }];
    }
  } else if (retry) {
    const m = moves[retry.moveIndex];
    boardFen = retry.fen;
    badge = retry.result ? { square: retry.result.uci.slice(2, 4), cls: retry.result.classification } : null;
    lastMove = retry.result ? uciToMove(retry.result.uci) : null;
    lastMoveColor = retry.result ? `${CLASS_META[retry.result.classification].color}80` : undefined;
    movableColor = retry.status === 'waiting' ? m.color : null;
    if (retry.status === 'revealed' && m.bestUci) {
      const mv = uciToMove(m.bestUci);
      arrows = [{ from: mv.from, to: mv.to, color: ARROW_COLORS.best }];
    } else if (retry.result?.reply && retry.status === 'result' && !['best', 'excellent', 'good'].includes(retry.result.classification)) {
      const mv = uciToMove(retry.result.reply.uci);
      arrows = [{ from: mv.from, to: mv.to, color: ARROW_COLORS.threat }];
    }
  } else if (analysis && !isWalking) {
    if (app.settings.showArrows && currentMove?.bestUci && !['best', 'book', 'brilliant', 'great'].includes(currentMove.classification)) {
      const mv = uciToMove(currentMove.bestUci);
      arrows.push({ from: mv.from, to: mv.to, color: ARROW_COLORS.best });
    }
    if (app.settings.showThreats) {
      const reply = analysis.positions[ply]?.lines[0];
      if (reply) {
        const mv = uciToMove(reply.uci);
        arrows.push({ from: mv.from, to: mv.to, color: ARROW_COLORS.threat });
      }
    }
  }

  // Eval for the bar.
  const evalPos: PositionEval | undefined = preview || retry ? undefined : positions[ply];
  const barCp = evalPos?.whiteCp ?? 0;
  const barMate = evalPos?.whiteMate ?? null;

  // Clocks (last known for each side at this ply).
  const clocks = useMemo(() => {
    const out: { w?: number; b?: number } = {};
    if (!parsed) return out;
    for (let i = 0; i < ply; i++) {
      const c = parsed.clocks[i];
      if (c !== undefined) out[parsed.moves[i].color] = c;
    }
    const base = game?.meta.timeControl ? parseInt(game.meta.timeControl.split('+')[0], 10) : NaN;
    if (parsed.clocks.some((c) => c !== undefined) && Number.isFinite(base) && !game?.meta.timeControl?.includes('/')) {
      out.w ??= base;
      out.b ??= base;
    }
    return out;
  }, [parsed, ply, game]);

  const graphMoves: GraphMove[] = useMemo(
    () =>
      analysis
        ? analysis.moves
        : (parsed?.moves ?? []).map((m, i) => ({ ply: i + 1, moveNumber: parseInt(m.before.split(' ')[5], 10), color: m.color, san: m.san })),
    [analysis, parsed],
  );

  const listMoves = useMemo(
    () =>
      analysis
        ? analysis.moves
        : (parsed?.moves ?? []).map((m, i) => ({ ...m, ply: i + 1, moveNumber: parseInt(m.before.split(' ')[5], 10), classification: undefined })),
    [analysis, parsed],
  );

  if (loadError) {
    return (
      <EmptyState icon={<X size={40} />} title="Can't open this game">
        {loadError}
        <div className="mt-4">
          <a className="btn btn-primary" href="#/">
            Back to games
          </a>
        </div>
      </EmptyState>
    );
  }
  if (!game || !parsed) {
    return (
      <div className="flex justify-center py-20">
        <Spinner size={28} />
      </div>
    );
  }

  const meta = game.meta;
  const topColor: 'w' | 'b' = orientation === 'white' ? 'b' : 'w';
  const bottomColor: 'w' | 'b' = orientation === 'white' ? 'w' : 'b';
  const player = (c: 'w' | 'b') => (c === 'w' ? meta.white : meta.black);
  const acc = (c: 'w' | 'b') => (analysis ? (c === 'w' ? analysis.white.accuracy : analysis.black.accuracy) : null);
  const sideToMoveNow = boardFen.split(' ')[1] as 'w' | 'b';
  const analyzing = job && (job.state === 'running' || job.state === 'queued');
  const staleDepth = analysis && depthChoice > analysis.depth;

  const reanalyze = (depth: number) => {
    setDepthChoice(depth);
    app.updateSettings({ depth });
    void analysisManager.enqueue(game, depth, { priority: true, force: true });
  };

  // ---- Pieces of UI --------------------------------------------------------
  const atStart = preview ? preview.index <= -1 : ply <= 0;
  const atEnd = preview ? preview.index >= preview.steps.length - 1 : ply >= totalPlies;

  const controls = (compact = false) => (
    <div className={`flex w-full items-center justify-between gap-2 ${compact ? '' : 'max-w-[640px]'}`}>
      <div className="flex shrink-0 items-center">
        <button
          className="icon-btn min-w-[36px] sm:min-w-[40px]"
          onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          title="Flip board (F)"
          aria-label="Flip board"
        >
          <FlipVertical2 size={18} />
        </button>
        <button
          className="icon-btn min-w-[36px] sm:min-w-[40px]"
          onClick={() => app.updateSettings({ sound: !app.settings.sound })}
          title={app.settings.sound ? 'Mute sounds' : 'Enable sounds'}
          aria-label="Toggle sound"
        >
          {app.settings.sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <button
          className={`icon-btn min-w-[36px] sm:min-w-[40px] ${app.settings.showThreats ? 'text-cls-blunder' : ''}`}
          onClick={() => app.updateSettings({ showThreats: !app.settings.showThreats })}
          title="Show opponent threats / best reply"
          aria-label="Toggle threats"
        >
          {app.settings.showThreats ? <Eye size={18} /> : <EyeOff size={18} />}
        </button>
      </div>
      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
        <button
          className="icon-btn hidden min-w-[36px] min-[430px]:inline-flex sm:min-w-[38px]"
          onClick={() => (preview ? stepPreview(-99) : goTo(0, false))}
          disabled={atStart}
          aria-label="First move"
          title="First move (Home)"
        >
          <ChevronFirst size={20} />
        </button>
        <button
          className="icon-btn h-11 min-w-[40px] rounded-xl bg-ink-800 ring-1 ring-ink-700 hover:bg-ink-700 sm:h-12 sm:min-w-[44px]"
          onClick={() => step(-1)}
          disabled={atStart}
          aria-label="Previous move"
          title="Previous single move (←)"
        >
          <ChevronLeft size={23} />
        </button>
        <button
          className="icon-btn h-11 min-w-[40px] rounded-xl bg-ink-800 ring-1 ring-ink-700 hover:bg-ink-700 sm:h-12 sm:min-w-[44px]"
          onClick={() => step(1)}
          disabled={atEnd}
          aria-label="Next single move"
          title="Next single move (→)"
        >
          <ChevronRight size={23} />
        </button>
        <button
          className="icon-btn hidden min-w-[36px] min-[480px]:inline-flex sm:min-w-[38px]"
          onClick={() => (preview ? stepPreview(99) : goTo(totalPlies, false))}
          disabled={atEnd}
          aria-label="Last move"
          title="Last move (End)"
        >
          <ChevronLast size={20} />
        </button>
        <button
          className="btn btn-primary h-12 max-w-[10.5rem] min-w-[5.25rem] flex-1 gap-1 rounded-xl px-3.5 text-base font-extrabold shadow-sm min-[375px]:min-w-[6.5rem] sm:min-w-[8rem] sm:px-5"
          onClick={goNextKeyMove}
          disabled={atEnd}
          aria-label="Next key move"
          title={moves.length && !preview ? 'Next key move (Space / Shift+→)' : 'Next move'}
        >
          <span>Next</span>
          <ChevronsRight size={22} strokeWidth={2.75} className="-mr-1" />
        </button>
      </div>
    </div>
  );

  const statusCard = (analyzing || job?.state === 'error' || !analysis) && (
    <section className="card p-3">
      {analyzing ? (
        <ProgressBar
          value={job!.progress}
          label={
            <span className="flex items-center gap-1.5">
              <Loader2 size={13} className="animate-spin" />
              {job!.state === 'queued' ? 'Queued…' : `Stockfish depth ${job!.depth} · reviewing ${Math.min(totalPlies + 1, Math.floor(job!.progress * (totalPlies + 1)) + 1)}/${totalPlies + 1} positions`}
            </span>
          }
        />
      ) : job?.state === 'error' ? (
        <div className="flex items-center justify-between gap-2 text-sm text-red-400">
          <span>Analysis failed: {job.error}</span>
          <button className="btn btn-ghost" onClick={() => reanalyze(depthChoice)}>
            <RefreshCw size={15} /> Retry
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-sm text-slate-400">
          <span>Not analyzed yet.</span>
          <button className="btn btn-primary" onClick={() => reanalyze(depthChoice)}>
            Analyze
          </button>
        </div>
      )}
    </section>
  );

  const coachCard = (
    <section className="card p-3 sm:p-4">
      {retry ? (
        <RetryPanel
          retry={retry}
          move={moves[retry.moveIndex]}
          candidates={retryCandidates}
          onReset={() => setRetry({ ...retry, fen: moves[retry.moveIndex].fenBefore, status: 'waiting', result: undefined })}
          onReveal={() => setRetry({ ...retry, fen: moves[retry.moveIndex].fenBefore, status: 'revealed', result: undefined })}
          onNext={() => nextRetry(1)}
          onPrev={() => nextRetry(-1)}
          onExit={() => {
            const m = moves[retry.moveIndex];
            setRetry(null);
            setPly(m.ply);
          }}
        />
      ) : preview ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
              <Lightbulb size={16} className="text-cls-great" /> {preview.title}
            </h3>
            <button className="icon-btn" onClick={() => setPreview(null)} aria-label="Close line preview">
              <X size={18} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1 text-sm">
            {preview.steps.map((s, i) => (
              <button
                key={i}
                onClick={() => setPreview({ ...preview, index: i, playing: false })}
                className={`rounded px-1.5 py-0.5 font-semibold ${i === preview.index ? 'bg-cls-great text-white' : 'bg-ink-700 text-slate-300'}`}
              >
                {s.san}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button className="btn btn-ghost" onClick={() => setPreview({ ...preview, playing: !preview.playing, index: preview.index >= preview.steps.length - 1 ? -1 : preview.index })}>
              {preview.playing ? <Square size={15} /> : <Play size={15} />} {preview.playing ? 'Pause' : 'Play'}
            </button>
            <button className="btn btn-ghost" onClick={() => setPreview(null)}>
              Back to game
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {currentMove ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <ClassPill cls={currentMove.classification} />
                <span className="text-sm font-bold text-slate-100">
                  {currentMove.moveNumber}
                  {currentMove.color === 'w' ? '.' : '...'}
                  {currentMove.san}
                </span>
                <span className="ml-auto rounded bg-ink-700 px-1.5 py-0.5 font-mono text-xs text-slate-300">
                  {analysis ? formatEval(analysis.positions[ply].whiteCp, analysis.positions[ply].whiteMate) : ''}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-slate-300">{currentMove.comment}</p>
              {currentMove.bestSan && !['best', 'book', 'brilliant', 'great'].includes(currentMove.classification) && (
                <p className="text-xs text-slate-400">
                  <span className="font-semibold text-cls-best">Best:</span> {currentMove.bestPvSan.slice(0, 6).join(' ')}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-ghost" onClick={showBestLine}>
                  <Lightbulb size={15} /> Show best line
                </button>
                {RETRY_CLASSES.includes(currentMove.classification) && (
                  <button className="btn btn-primary" onClick={() => startRetry(ply - 1)}>
                    <RotateCcw size={15} /> Retry
                  </button>
                )}
              </div>
            </>
          ) : analysis ? (
            <>
              <p className="text-sm text-slate-300">
                {analysis.opening ? (
                  <>
                    Opening: <span className="font-semibold text-slate-100">{analysis.opening.eco} · {analysis.opening.name}</span>.{' '}
                  </>
                ) : null}
                Tap <span className="font-semibold text-accent">Next</span> to jump through key moments, use <span className="font-semibold text-slate-200">&lt; &gt;</span>
                {layout.isPhone ? ' or swipe the board' : ' (or ← →)'} for single moves, or tap the graph.
              </p>
              <div className="flex flex-wrap gap-2">
                <button className="btn btn-ghost" onClick={showBestLine}>
                  <Lightbulb size={15} /> Engine line
                </button>
                {retryCandidates.length > 0 && (
                  <button className="btn btn-primary" onClick={() => startRetry(retryCandidates[0].ply - 1)}>
                    <Target size={15} /> Retry mistakes ({retryCandidates.length})
                  </button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm text-slate-400">Browsing moves while Stockfish reviews the game…</p>
          )}
          {analysis && !currentMove ? null : analysis && retryCandidates.length > 0 && currentMove && !RETRY_CLASSES.includes(currentMove.classification) ? (
            <button className="self-start text-xs font-semibold text-slate-400 hover:text-slate-200" onClick={() => nextRetry(1)}>
              Retry mistakes mode ({retryCandidates.length}) →
            </button>
          ) : null}
        </div>
      )}
    </section>
  );

  const movesCard = (
    <section className="card p-2">
      <div className="mb-1 flex items-center justify-between px-2 pt-1">
        <h3 className="text-sm font-bold text-slate-200">Moves</h3>
        <span className="text-xs text-slate-500">{meta.result}</span>
      </div>
      <MoveList moves={listMoves} ply={ply} onSelect={(p) => goTo(p, false)} maxHeight={layout.sideBySide ? '18rem' : layout.isLandscapePhone ? '12rem' : '24rem'} />
    </section>
  );

  const summaryCard = analysis ? (
    <SummaryCard
      analysis={analysis}
      onJumpTo={(cls, color) => {
        const first = analysis.moves.find((m) => m.classification === cls && m.color === color && m.ply > ply) ?? analysis.moves.find((m) => m.classification === cls && m.color === color);
        if (first) {
          goTo(first.ply, false);
          if (!layout.sideBySide) setTab('coach');
        }
      }}
    />
  ) : (
    <section className="card p-4 text-sm text-slate-400">The summary appears once the review finishes.</section>
  );

  const graph = (
    <div className="w-full">
      <EvalGraph positions={positions} moves={graphMoves} ply={ply} onSelect={(p) => goTo(p, false)} height={layout.isPhone ? 80 : 110} />
    </div>
  );

  const header = (
    <div className="flex flex-wrap items-center gap-2">
      <button className="icon-btn -ml-2" onClick={() => (window.history.length > 1 ? window.history.back() : navigate({ name: 'home' }))} aria-label="Back">
        <ArrowLeft size={20} />
      </button>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-base font-bold text-white sm:text-lg">
          {meta.white.username} <span className="text-slate-500">vs</span> {meta.black.username}
        </h1>
        <p className="truncate text-xs text-slate-400">
          {meta.result} · {meta.termination ?? meta.event ?? ''} {meta.endTime ? `· ${new Date(meta.endTime).toLocaleDateString()}` : ''}
        </p>
      </div>
      <select
        value={depthChoice}
        onChange={(e) => setDepthChoice(parseInt(e.target.value, 10))}
        className="h-9 shrink-0 rounded-lg bg-ink-800 px-2 text-sm font-semibold text-slate-300 ring-1 ring-ink-700 outline-none"
        aria-label="Engine depth"
        title="Stockfish search depth (12 = fast review, 16–18 = deep dive)"
      >
        {[10, 12, 14, 16, 18].map((d) => (
          <option key={d} value={d}>
            Depth {d}
          </option>
        ))}
      </select>
      {(staleDepth || (analysis && depthChoice !== analysis.depth)) && !analyzing && (
        <button className="btn btn-ghost h-9 shrink-0 px-2.5 sm:px-3" onClick={() => reanalyze(depthChoice)} aria-label="Re-analyze">
          <RefreshCw size={15} /> <span className="hidden sm:inline">Re-analyze</span>
        </button>
      )}
      {meta.url && (
        <a href={meta.url} target="_blank" rel="noreferrer" className="icon-btn" title="Open on Chess.com" aria-label="Open on Chess.com">
          <ExternalLink size={18} />
        </a>
      )}
    </div>
  );

  const showGraphInBoardCol = !layout.isLandscapePhone;

  return (
    <div className={`flex flex-col gap-3 ${layout.bottomControls ? 'pb-[calc(72px+var(--sab))]' : layout.isLandscapePhone ? 'pb-1' : 'pb-4'}`}>
      {!layout.isLandscapePhone && header}
      <div className="review-grid">
        <div className="review-board-col">
          <div className="board-frame">
            <PlayerStrip
              name={player(topColor).username}
              rating={player(topColor).rating}
              color={topColor}
              fen={boardFen}
              accuracy={acc(topColor)}
              clock={clocks[topColor]}
              active={sideToMoveNow === topColor}
            />
            <div className="flex w-full items-stretch gap-1.5 sm:gap-2">
              <div className="w-[18px] shrink-0 sm:w-6">
                <EvalBar whiteCp={barCp} whiteMate={barMate} orientation={orientation} loading={!evalPos && !preview && !retry} />
              </div>
              <div className="min-w-0 flex-1">
                <Board
                  id="review-board"
                  fen={boardFen}
                  orientation={orientation}
                  arrows={arrows}
                  lastMove={lastMove}
                  lastMoveColor={lastMoveColor}
                  badge={badge}
                  movableColor={movableColor}
                  onMove={onRetryMove}
                  onSwipe={(d) => step(d === 'next' ? 1 : -1)}
                  animationMs={isWalking && walk ? Math.min(165, Math.round(walk.stepMs * 0.72)) : 180}
                />
              </div>
            </div>
            <PlayerStrip
              name={player(bottomColor).username}
              rating={player(bottomColor).rating}
              color={bottomColor}
              fen={boardFen}
              accuracy={acc(bottomColor)}
              clock={clocks[bottomColor]}
              active={sideToMoveNow === bottomColor}
            />
          </div>
          {!layout.bottomControls && !layout.isLandscapePhone && <div className="board-frame">{controls()}</div>}
          {showGraphInBoardCol && <div className="board-frame">{graph}</div>}
        </div>

        <div className="review-panel scrollbar-thin">
          {layout.isLandscapePhone && header}
          {layout.isLandscapePhone && controls(true)}
          {statusCard}
          {layout.isLandscapePhone && graph}
          {layout.sideBySide ? (
            <>
              {coachCard}
              {summaryCard}
              {movesCard}
            </>
          ) : (
            <>
              <div className="flex rounded-xl bg-ink-800 p-1 ring-1 ring-ink-700" role="tablist">
                {(
                  [
                    ['coach', 'Coach', Lightbulb],
                    ['moves', 'Moves', ListOrdered],
                    ['summary', 'Summary', Target],
                  ] as const
                ).map(([key, label, Icon]) => (
                  <button
                    key={key}
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                    className={`flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg text-sm font-semibold ${tab === key ? 'bg-ink-600 text-white' : 'text-slate-400'}`}
                  >
                    <Icon size={15} /> {label}
                  </button>
                ))}
              </div>
              {tab === 'coach' && coachCard}
              {tab === 'moves' && movesCard}
              {tab === 'summary' && summaryCard}
            </>
          )}
        </div>
      </div>

      {layout.bottomControls && (
        <div className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-ink-700 bg-ink-900/95 px-2.5 backdrop-blur">
          <div className="mx-auto flex h-[68px] max-w-lg items-center">{controls(true)}</div>
        </div>
      )}
    </div>
  );
}

function RetryPanel({
  retry,
  move,
  candidates,
  onReset,
  onReveal,
  onNext,
  onPrev,
  onExit,
}: {
  retry: RetryState;
  move: MoveAnalysis;
  candidates: MoveAnalysis[];
  onReset: () => void;
  onReveal: () => void;
  onNext: () => void;
  onPrev: () => void;
  onExit: () => void;
}) {
  const idx = candidates.findIndex((c) => c.ply === move.ply);
  const good = retry.result && ['best', 'excellent', 'good'].includes(retry.result.classification);
  const side = move.color === 'w' ? 'White' : 'Black';
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
          <Target size={16} className="text-accent" /> Retry mistake {idx >= 0 ? `${idx + 1}/${candidates.length}` : ''}
        </h3>
        <button className="icon-btn" onClick={onExit} aria-label="Exit retry mode">
          <X size={18} />
        </button>
      </div>
      <p className="text-sm text-slate-300">
        In the game {side} played{' '}
        <span className="font-semibold" style={{ color: CLASS_META[move.classification].color }}>
          {move.moveNumber}
          {move.color === 'w' ? '.' : '...'}
          {move.san} ({CLASS_META[move.classification].label})
        </span>
        . Find a better move for {side} — drag or tap a piece.
      </p>
      {retry.status === 'thinking' && (
        <p className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 size={15} className="animate-spin" /> Stockfish is checking your move…
        </p>
      )}
      {retry.error && <p className="text-sm text-red-400">{retry.error}</p>}
      {retry.result && (
        <div className="rounded-lg p-3" style={{ background: `${CLASS_META[retry.result.classification].color}1f` }}>
          <div className="flex items-center gap-2">
            <ClassIcon cls={retry.result.classification} size={22} />
            <span className="font-bold text-slate-100">
              {retry.result.san} is {CLASS_META[retry.result.classification].label.toLowerCase()}
              {good ? '!' : '.'}
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-300">
            {good
              ? retry.result.uci === move.bestUci
                ? 'That is exactly the engine’s top choice.'
                : `Much better than ${move.san}. Engine’s top choice was ${move.bestSan}.`
              : `This still gives away ${Math.round(retry.result.loss)}% winning chances${retry.result.reply ? ` — watch out for ${retry.result.reply.san} (red arrow)` : ''}.`}
          </p>
        </div>
      )}
      {retry.status === 'revealed' && (
        <p className="text-sm text-slate-300">
          The best move was <span className="font-semibold text-cls-best">{move.bestSan}</span> (green arrow). Line: {move.bestPvSan.slice(0, 6).join(' ')}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(retry.status === 'result' || retry.status === 'revealed') && (
          <button className="btn btn-ghost" onClick={onReset}>
            <RotateCcw size={15} /> Try again
          </button>
        )}
        {retry.status !== 'revealed' && (
          <button className="btn btn-ghost" onClick={onReveal}>
            <Lightbulb size={15} /> Show solution
          </button>
        )}
        {candidates.length > 1 && (
          <>
            <button className="btn btn-ghost" onClick={onPrev} aria-label="Previous mistake">
              <ChevronLeft size={16} />
            </button>
            <button className="btn btn-primary" onClick={onNext}>
              Next mistake <ChevronRight size={16} />
            </button>
          </>
        )}
      </div>
      <p className="text-xs text-slate-500">{lookupPosition(move.fenBefore)?.name ?? ''}</p>
    </div>
  );
}

