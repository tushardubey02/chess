import { Calendar, ChevronDown, ClipboardPaste, Flame, Loader2, LogOut, Microscope, RefreshCw, Search, Sparkles, Sun, Timer, Trash2, Trophy, Zap } from 'lucide-react';
import { useMemo, useState } from 'react';
import { userColor, userOutcome } from '../api/chesscom.ts';
import { PgnModal } from '../components/PgnModal.tsx';
import { ProgressBar, Spinner } from '../components/ui.tsx';
import { SAMPLE_GAMES } from '../data/sampleGames.ts';
import { analysisManager } from '../lib/analysisManager.ts';
import { metaFromPgn, formatTimeControl } from '../lib/pgn.ts';
import { lookupPosition } from '../lib/openingBook.ts';
import { navigate, useAnalysisQueue, useApp } from '../state/AppContext.tsx';
import type { GameAnalysis, StoredGame, TimeClass } from '../types.ts';

export const TIME_CLASS_ICON: Record<string, typeof Zap> = { bullet: Zap, blitz: Flame, rapid: Timer, daily: Sun, classical: Timer, unknown: Timer };

function formatDate(ms?: number): string {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function HomeView() {
  const app = useApp();
  const [input, setInput] = useState(app.settings.lastUsername);
  const [pgnOpen, setPgnOpen] = useState(false);
  const [tc, setTc] = useState<TimeClass | 'all'>('all');
  const [result, setResult] = useState<'all' | 'win' | 'loss' | 'draw'>('all');
  const [color, setColor] = useState<'all' | 'w' | 'b'>('all');
  const [query, setQuery] = useState('');
  const [visible, setVisible] = useState(25);
  useAnalysisQueue();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return app.games.filter((g) => {
      if (tc !== 'all' && g.meta.timeClass !== tc) return false;
      if (result !== 'all' && userOutcome(g.meta, app.username) !== result) return false;
      if (color !== 'all' && userColor(g.meta, app.username) !== color) return false;
      if (q) {
        const hay = `${g.meta.white.username} ${g.meta.black.username} ${g.meta.openingName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [app.games, app.username, tc, result, color, query]);

  const openSample = async (key: string) => {
    const s = SAMPLE_GAMES.find((x) => x.key === key)!;
    const { meta } = metaFromPgn(s.pgn, 'sample');
    await app.rememberGame({ meta, pgn: s.pgn });
    navigate({ name: 'review', id: meta.id });
  };

  const batchAnalyze = (n: number) => {
    const todo = filtered.filter((g) => !app.analysesById.has(g.meta.id)).slice(0, n);
    for (const g of todo) void analysisManager.enqueue(g, app.settings.batchDepth);
  };

  const unanalyzedCount = filtered.filter((g) => !app.analysesById.has(g.meta.id)).length;
  const otherAnalyses = app.analyses.filter((a) => a.meta.source !== 'chesscom' || !app.username || !userColor(a.meta, app.username)).slice(0, 8);

  return (
    <div className="flex flex-col gap-4 sm:gap-6">
      {/* Connect card */}
      <section className="card overflow-hidden">
        <div className="bg-gradient-to-br from-accent/15 via-transparent to-transparent p-4 sm:p-6">
          <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-3xl">Game Review &amp; Personal Coach</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Stockfish 19 runs right in your browser. Connect your Chess.com account for full reviews, an opening explorer and data-backed coaching — free and private.
          </p>
          <form
            className="mt-4 flex flex-col gap-2 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              void app.connect(input);
            }}
          >
            <div className="relative flex-1">
              <Search size={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-slate-500" />
              <input
                name="username"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Chess.com username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                className="h-12 w-full rounded-xl border border-ink-600 bg-ink-900 pr-3 pl-10 text-slate-100 outline-none focus:border-accent"
              />
            </div>
            <button type="submit" className="btn btn-primary h-12 px-6" disabled={!input.trim() || app.loadingAccount}>
              {app.loadingAccount ? <Loader2 size={18} className="animate-spin" /> : <Trophy size={18} />}
              Load games
            </button>
          </form>
          {app.accountError && <p className="mt-2 text-sm text-red-400">{app.accountError}</p>}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button className="btn btn-ghost" onClick={() => setPgnOpen(true)}>
              <ClipboardPaste size={16} /> Paste PGN
            </button>
            <span className="hidden text-xs text-slate-500 sm:inline">or try a classic:</span>
            {SAMPLE_GAMES.map((s) => (
              <button key={s.key} className="btn btn-ghost" onClick={() => openSample(s.key)} title={s.description}>
                <Sparkles size={15} className="text-cls-brilliant" /> {s.title}
              </button>
            ))}
          </div>
        </div>
      </section>

      {app.profile && <ProfileCard />}

      {app.profile && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="mr-auto text-lg font-bold text-white">Recent games</h2>
            {unanalyzedCount > 0 && (
              <button className="btn btn-ghost" onClick={() => batchAnalyze(10)} title={`Analyze at depth ${app.settings.batchDepth} for Coach insights`}>
                <Microscope size={16} /> Analyze {Math.min(10, unanalyzedCount)} for insights
              </button>
            )}
            <button
              className="icon-btn"
              onClick={() => void app.connect(app.username, true)}
              disabled={app.loadingGames}
              title="Refresh from Chess.com"
              aria-label="Refresh"
            >
              <RefreshCw size={18} className={app.loadingGames ? 'animate-spin' : ''} />
            </button>
          </div>

          {app.refreshInfo && !app.loadingGames && (
            <p className="rounded-xl bg-ink-800/80 px-3 py-2 text-xs text-slate-300 ring-1 ring-ink-700">
              {app.refreshInfo.newCount > 0 ? (
                <>
                  Loaded <span className="font-semibold text-accent">{app.refreshInfo.newCount}</span> new game{app.refreshInfo.newCount > 1 ? 's' : ''} from Chess.com.
                </>
              ) : (
                <>
                  Checked Chess.com at {new Date(app.refreshInfo.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} — no newer games published yet.
                  Chess.com’s public API CDN can take a few minutes to publish a just-finished match (or tap{' '}
                  <button type="button" className="font-semibold text-accent underline" onClick={() => setPgnOpen(true)}>
                    Paste PGN
                  </button>{' '}
                  for instant review).
                </>
              )}
            </p>
          )}

          <div className="no-scrollbar -mx-3 flex gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
            {(['all', 'rapid', 'blitz', 'bullet', 'daily'] as const).map((t) => {
              const Icon = t === 'all' ? Calendar : TIME_CLASS_ICON[t];
              return (
                <button
                  key={t}
                  onClick={() => setTc(t)}
                  className={`flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-semibold capitalize ${tc === t ? 'bg-accent text-ink-950' : 'bg-ink-800 text-slate-300 ring-1 ring-ink-700'}`}
                >
                  <Icon size={15} /> {t}
                </button>
              );
            })}
            <select value={result} onChange={(e) => setResult(e.target.value as typeof result)} className="h-9 shrink-0 rounded-full bg-ink-800 px-3 text-sm font-semibold text-slate-300 ring-1 ring-ink-700 outline-none">
              <option value="all">All results</option>
              <option value="win">Wins</option>
              <option value="loss">Losses</option>
              <option value="draw">Draws</option>
            </select>
            <select value={color} onChange={(e) => setColor(e.target.value as typeof color)} className="h-9 shrink-0 rounded-full bg-ink-800 px-3 text-sm font-semibold text-slate-300 ring-1 ring-ink-700 outline-none">
              <option value="all">Both colors</option>
              <option value="w">As White</option>
              <option value="b">As Black</option>
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter opponent / opening"
              className="h-9 min-w-[12rem] shrink-0 rounded-full bg-ink-800 px-3 text-sm text-slate-200 ring-1 ring-ink-700 outline-none focus:ring-accent"
            />
          </div>

          {app.loadingGames && (
            <ProgressBar value={app.gamesProgress ? app.gamesProgress.loaded / Math.max(1, app.gamesProgress.total) : 0.1} label="Loading monthly archives from Chess.com…" />
          )}

          <div className="flex flex-col gap-2">
            {filtered.slice(0, visible).map((g) => (
              <GameRow key={g.meta.id} game={g} analysis={app.analysesById.get(g.meta.id)} />
            ))}
            {!app.loadingGames && filtered.length === 0 && (
              <p className="card p-6 text-center text-sm text-slate-400">No games match these filters in the loaded months.</p>
            )}
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {visible < filtered.length && (
              <button className="btn btn-ghost" onClick={() => setVisible((v) => v + 25)}>
                <ChevronDown size={16} /> Show more ({filtered.length - visible} left)
              </button>
            )}
            {app.archivesLoaded < app.archivesTotal && (
              <button className="btn btn-ghost" onClick={() => app.loadMoreGames()} disabled={app.loadingGames}>
                {app.loadingGames ? <Spinner /> : <Calendar size={16} />} Load older months ({app.archivesTotal - app.archivesLoaded} left)
              </button>
            )}
          </div>
        </section>
      )}

      {otherAnalyses.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-bold text-white">Recently reviewed</h2>
          {otherAnalyses.map((a) => (
            <AnalyzedRow key={a.id} a={a} onDelete={() => app.deleteAnalysis(a.id)} />
          ))}
        </section>
      )}

      <PgnModal open={pgnOpen} onClose={() => setPgnOpen(false)} />
    </div>
  );
}

function ProfileCard() {
  const { profile, stats, disconnect } = useApp();
  if (!profile) return null;
  const order = ['rapid', 'blitz', 'bullet', 'daily'] as const;
  return (
    <section className="card p-4 sm:p-5">
      <div className="flex items-center gap-3 sm:gap-4">
        {profile.avatar ? (
          <img src={profile.avatar} alt="" className="h-14 w-14 rounded-xl object-cover sm:h-16 sm:w-16" />
        ) : (
          <div className="flex h-14 w-14 items-center justify-center rounded-xl bg-ink-600 text-2xl font-bold">{profile.username[0]?.toUpperCase()}</div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {profile.title && <span className="rounded bg-[#a32a2a] px-1.5 text-xs font-bold text-white">{profile.title}</span>}
            <a href={profile.url} target="_blank" rel="noreferrer" className="truncate text-lg font-bold text-white hover:underline">
              {profile.username}
            </a>
            {profile.country && <span className="text-xs text-slate-500">{profile.country}</span>}
          </div>
          {profile.name && <div className="truncate text-sm text-slate-400">{profile.name}</div>}
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            {profile.joined && <span>Joined {new Date(profile.joined * 1000).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })}</span>}
            {profile.status && <span className="capitalize">{profile.status.replace(/_/g, ' ')}</span>}
            {profile.league && <span>{profile.league} league</span>}
          </div>
        </div>
        <button className="icon-btn" onClick={disconnect} title="Disconnect" aria-label="Disconnect account">
          <LogOut size={18} />
        </button>
      </div>
      {stats && (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {order.map((k) => {
            const r = stats[k];
            const Icon = TIME_CLASS_ICON[k];
            const total = r ? r.win + r.loss + r.draw : 0;
            return (
              <div key={k} className="rounded-xl bg-ink-850 p-3 ring-1 ring-ink-700">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-400 capitalize">
                  <Icon size={14} /> {k}
                </div>
                <div className="mt-1 text-2xl font-extrabold text-white tabular-nums">{r?.rating ?? '—'}</div>
                {r && total > 0 ? (
                  <>
                    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-ink-700">
                      <div className="bg-accent" style={{ width: `${(r.win / total) * 100}%` }} />
                      <div className="bg-slate-500" style={{ width: `${(r.draw / total) * 100}%` }} />
                      <div className="bg-cls-blunder" style={{ width: `${(r.loss / total) * 100}%` }} />
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 tabular-nums">
                      {r.win}W · {r.draw}D · {r.loss}L
                    </div>
                  </>
                ) : (
                  <div className="mt-2 text-[11px] text-slate-500">No games</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ResultBadge({ outcome }: { outcome: 'win' | 'loss' | 'draw' | null }) {
  const map = { win: ['W', 'bg-accent text-ink-950'], loss: ['L', 'bg-cls-blunder text-white'], draw: ['D', 'bg-slate-500 text-white'] } as const;
  const [t, c] = outcome ? map[outcome] : ['–', 'bg-ink-600 text-slate-300'];
  return <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold ${c}`}>{t}</span>;
}

function openingFor(g: StoredGame): string {
  if (g.meta.openingName) return g.meta.openingName;
  return g.meta.eco ?? '';
}

function GameRow({ game, analysis }: { game: StoredGame; analysis?: GameAnalysis }) {
  const app = useApp();
  const job = analysisManager.get(game.meta.id);
  const me = userColor(game.meta, app.username);
  const outcome = userOutcome(game.meta, app.username);
  const opp = me === 'b' ? game.meta.white : game.meta.black;
  const mine = me === 'b' ? game.meta.black : game.meta.white;
  const Icon = TIME_CLASS_ICON[game.meta.timeClass] ?? Timer;
  const myAcc = analysis ? (me === 'b' ? analysis.black.accuracy : analysis.white.accuracy) : me && game.meta.chesscomAccuracy ? game.meta.chesscomAccuracy[me === 'w' ? 'white' : 'black'] : undefined;
  const running = job && (job.state === 'running' || job.state === 'queued');

  return (
    <div className="card flex items-center gap-3 p-2.5 sm:p-3">
      <ResultBadge outcome={outcome} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-1.5 text-sm">
          <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${me === 'b' ? 'bg-[#f1f1f1]' : 'bg-[#403d39] ring-1 ring-slate-500'}`} title={`Opponent plays ${me === 'b' ? 'White' : 'Black'}`} />
          <span className="truncate font-semibold text-slate-100">{opp.username}</span>
          {opp.rating && <span className="shrink-0 text-xs text-slate-400">({opp.rating})</span>}
          {mine.rating && <span className="ml-auto hidden shrink-0 text-xs text-slate-500 sm:inline">you {mine.rating}</span>}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-slate-400">
          <span className="flex shrink-0 items-center gap-1 capitalize">
            <Icon size={12} /> {formatTimeControl(game.meta.timeControl)}
          </span>
          <span className="truncate">{openingFor(game)}</span>
        </div>
        {running && <ProgressBar value={job.progress} className="mt-1.5" />}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {myAcc !== undefined && (
          <span className="rounded-md bg-ink-700 px-1.5 py-0.5 text-xs font-bold text-slate-200 tabular-nums" title={analysis ? 'Accuracy (this app)' : 'Accuracy (Chess.com)'}>
            {myAcc.toFixed(1)}%
          </span>
        )}
        <span className="hidden text-[11px] text-slate-500 min-[420px]:inline">{formatDate(game.meta.endTime)}</span>
      </div>
      <button
        className={`btn shrink-0 px-3 ${analysis ? 'btn-ghost' : 'btn-primary'}`}
        onClick={() => {
          void app.rememberGame(game);
          navigate({ name: 'review', id: game.meta.id });
        }}
        aria-label={analysis ? 'Open review' : 'Analyze game'}
      >
        <Microscope size={16} />
        <span className="hidden sm:inline">{analysis ? 'Review' : 'Analyze'}</span>
      </button>
    </div>
  );
}

function AnalyzedRow({ a, onDelete }: { a: GameAnalysis; onDelete: () => void }) {
  const fen = a.positions[Math.min(a.positions.length - 1, (a.opening?.plies ?? 0))]?.fen;
  const opening = a.opening?.name ?? (fen ? lookupPosition(fen)?.name : undefined) ?? a.meta.openingName;
  return (
    <div className="card flex items-center gap-3 p-2.5 sm:p-3">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-slate-100">
          {a.meta.white.username} <span className="text-slate-500">vs</span> {a.meta.black.username}
          <span className="ml-2 text-xs text-slate-400">{a.meta.result}</span>
        </div>
        <div className="truncate text-xs text-slate-400">
          {opening ?? 'Unknown opening'} · depth {a.depth} · {a.white.accuracy.toFixed(1)} / {a.black.accuracy.toFixed(1)}
        </div>
      </div>
      <button className="icon-btn" onClick={onDelete} title="Delete analysis" aria-label="Delete analysis">
        <Trash2 size={16} />
      </button>
      <a className="btn btn-ghost px-3" href={`#/review/${encodeURIComponent(a.id)}`}>
        <Microscope size={16} /> <span className="hidden sm:inline">Review</span>
      </a>
    </div>
  );
}
