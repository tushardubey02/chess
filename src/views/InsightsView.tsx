import { AlertTriangle, BarChart3, BookOpen, CheckCircle2, Clock, Crosshair, Flag, Lightbulb, Loader2, Microscope, Target, TrendingUp, UserRound } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { userColor } from '../api/chesscom.ts';
import { ClassIcon, CLASS_META } from '../components/ClassBadge.tsx';
import { EmptyState, ProgressBar } from '../components/ui.tsx';
import { WdlBar } from '../components/WdlBar.tsx';
import { analysisManager } from '../lib/analysisManager.ts';
import { computeInsights, type Insights, type Tip } from '../lib/insights.ts';
import { CLASSIFICATION_ORDER } from '../lib/metrics.ts';
import { routeHref, useAnalysisQueue, useApp } from '../state/AppContext.tsx';

const TOOLTIP_STYLE = { background: '#151a23', border: '1px solid #2a3140', borderRadius: 8, fontSize: 12 };
const AXIS = { tick: { fill: '#94a3b8', fontSize: 11 }, stroke: '#3b4456' };

export function InsightsView() {
  const app = useApp();
  const queue = useAnalysisQueue();
  const ins = useMemo(() => computeInsights(app.analyses, app.games, app.username), [app.analyses, app.games, app.username]);

  const unanalyzed = useMemo(
    () => (app.username ? app.games.filter((g) => userColor(g.meta, app.username) && !app.analysesById.has(g.meta.id)) : []),
    [app.games, app.analysesById, app.username],
  );
  const batchJobs = queue.list().filter((j) => !j.priority && (j.state === 'queued' || j.state === 'running'));
  const running = batchJobs.find((j) => j.state === 'running');
  const analyzeMore = (n: number) => {
    for (const g of unanalyzed.slice(0, n)) void analysisManager.enqueue(g, app.settings.batchDepth);
  };

  const batchBar = (
    <div className="card flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:p-4">
      <div className="min-w-0 flex-1 text-sm text-slate-300">
        {batchJobs.length ? (
          <ProgressBar value={running?.progress ?? 0} label={`Analyzing ${batchJobs.length} game${batchJobs.length > 1 ? 's' : ''} at depth ${app.settings.batchDepth}…`} />
        ) : unanalyzed.length ? (
          <>
            <span className="font-semibold text-slate-100">{unanalyzed.length}</span> of your loaded games aren’t analyzed yet. More games → sharper coaching.
          </>
        ) : app.username ? (
          'All loaded games are analyzed. Load older months from the Games tab for more data.'
        ) : (
          'Connect your Chess.com account on the Games tab to analyze your games in bulk.'
        )}
      </div>
      {unanalyzed.length > 0 && (
        <div className="flex shrink-0 gap-2">
          <button className="btn btn-primary" onClick={() => analyzeMore(10)} disabled={batchJobs.length > 0}>
            <Microscope size={16} /> Analyze {Math.min(10, unanalyzed.length)}
          </button>
          {unanalyzed.length > 10 && (
            <button className="btn btn-ghost" onClick={() => analyzeMore(25)} disabled={batchJobs.length > 0}>
              {Math.min(25, unanalyzed.length)}
            </button>
          )}
        </div>
      )}
      {batchJobs.length > 0 && (
        <button className="btn btn-ghost shrink-0" onClick={() => batchJobs.forEach((j) => analysisManager.cancel(j.id))}>
          Stop
        </button>
      )}
    </div>
  );

  if (!ins.player) {
    return (
      <div className="flex flex-col gap-4">
        <EmptyState icon={<UserRound size={28} />} title="Your personal coach needs games">
          Connect your Chess.com account on the{' '}
          <a href="#/" className="font-semibold text-accent underline">
            Games
          </a>{' '}
          tab and analyze a few games. Insights look at accuracy by phase and time control, when you blunder, how you use your clock, and which openings and tactics
          cost you points.
        </EmptyState>
      </div>
    );
  }

  if (ins.games === 0) {
    return (
      <div className="flex flex-col gap-4">
        {batchBar}
        <EmptyState icon={<BarChart3 size={28} />} title={`No analyzed games for ${ins.player} yet`}>
          {app.loadingGames ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 size={15} className="animate-spin" /> Loading games…
            </span>
          ) : (
            'Analyze your recent games above (Stockfish runs in your browser) and your coaching report will appear here.'
          )}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
            <BarChart3 size={22} className="text-accent" /> Personal Coach
          </h1>
          <p className="text-sm text-slate-400">
            Based on {ins.games} analyzed game{ins.games > 1 ? 's' : ''} by <span className="font-semibold text-slate-200">{ins.player}</span>
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Avg accuracy" value={ins.accuracy != null ? `${ins.accuracy.toFixed(1)}%` : '—'} />
          <Stat label="Est. rating" value={ins.estimatedRating ?? '—'} />
          <Stat label="Blunders/game" value={(ins.counts.blunder / ins.games).toFixed(2)} />
        </div>
      </div>

      {batchBar}

      <section className="flex flex-col gap-2">
        <h2 className="flex items-center gap-2 text-sm font-bold text-slate-200">
          <Lightbulb size={16} className="text-accent" /> Coach’s notes
        </h2>
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {ins.tips.map((t, i) => (
            <TipCard key={i} tip={t} />
          ))}
        </div>
      </section>

      <div className="split-2">
        <Card title="Accuracy trend" icon={<TrendingUp size={16} />}>
          {ins.trend.length >= 2 ? (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={ins.trend} margin={{ left: -18, right: 4, top: 6, bottom: 0 }}>
                  <CartesianGrid stroke="#2a3140" vertical={false} />
                  <XAxis dataKey="label" {...AXIS} minTickGap={16} />
                  <YAxis yAxisId="acc" domain={[0, 100]} {...AXIS} />
                  <YAxis yAxisId="elo" orientation="right" domain={['dataMin - 100', 'dataMax + 100']} hide />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    labelFormatter={(_l, p) => {
                      const d = p?.[0]?.payload as Insights['trend'][number] | undefined;
                      return d ? `${d.label} vs ${d.opponent} (${d.outcome})` : '';
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line yAxisId="acc" type="monotone" dataKey="accuracy" name="Accuracy %" stroke="#81b64c" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
                  <Line yAxisId="elo" type="monotone" dataKey="rating" name="Est. rating" stroke="#5c8bb0" strokeWidth={1.5} dot={false} strokeDasharray="4 3" isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Analyze at least two games to see a trend.</p>
          )}
        </Card>

        <Card title="Accuracy by phase & time control" icon={<Target size={16} />}>
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={ins.phases.map((p) => ({ name: p.phase[0].toUpperCase() + p.phase.slice(1), accuracy: p.accuracy != null ? +p.accuracy.toFixed(1) : 0 }))} margin={{ left: -22, right: 4, top: 6 }}>
                  <CartesianGrid stroke="#2a3140" vertical={false} />
                  <XAxis dataKey="name" {...AXIS} />
                  <YAxis domain={[0, 100]} {...AXIS} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'rgba(255,255,255,0.04)' }} />
                  <Bar dataKey="accuracy" name="Accuracy %" fill="#81b64c" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <ul className="flex flex-col gap-2 text-sm">
              {ins.timeClasses.map((t) => (
                <li key={t.timeClass} className="rounded-lg bg-ink-900/60 p-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200 capitalize">{t.timeClass}</span>
                    <span className="text-xs text-slate-400">
                      {t.games} games · <span className="font-semibold text-slate-100">{t.accuracy?.toFixed(1) ?? '—'}%</span>
                    </span>
                  </div>
                  <WdlBar wins={t.wins} draws={t.draws} losses={t.losses} className="mt-1.5" />
                </li>
              ))}
            </ul>
          </div>
        </Card>

        <Card title="When do you make mistakes?" icon={<AlertTriangle size={16} />}>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={ins.buckets} margin={{ left: -22, right: 4, top: 6 }}>
                <CartesianGrid stroke="#2a3140" vertical={false} />
                <XAxis dataKey="label" {...AXIS} />
                <YAxis allowDecimals={false} {...AXIS} />
                <Tooltip
                  contentStyle={TOOLTIP_STYLE}
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  labelFormatter={(l, p) => {
                    const b = p?.[0]?.payload as Insights['buckets'][number] | undefined;
                    return `Moves ${l}${b ? ` · ${b.errorRate.toFixed(1)} errors / 100 moves` : ''}`;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="blunders" name="Blunders" stackId="e" fill={CLASS_META.blunder.color} isAnimationActive={false} />
                <Bar dataKey="mistakes" name="Mistakes" stackId="e" fill={CLASS_META.mistake.color} isAnimationActive={false} />
                <Bar dataKey="misses" name="Misses" stackId="e" fill={CLASS_META.miss.color} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-1 text-xs text-slate-500">Move numbers (full moves) of your blunders, mistakes and misses.</p>
        </Card>

        <Card title="Move quality" icon={<CheckCircle2 size={16} />}>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 min-[420px]:grid-cols-3">
            {CLASSIFICATION_ORDER.map((c) => (
              <div key={c} className="flex items-center gap-2 text-sm">
                <ClassIcon cls={c} size={18} />
                <span className="flex-1 truncate text-slate-300">{CLASS_META[c].label}</span>
                <span className="font-semibold text-slate-100 tabular-nums">{ins.counts[c]}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {ins.userMoves} moves · {((ins.counts.best + ins.counts.brilliant + ins.counts.great) / Math.max(1, ins.userMoves - ins.counts.book) * 100).toFixed(0)}% matched the
            engine’s top choice (non-book)
          </p>
        </Card>

        <TimeCard ins={ins} />

        <Card title="Results & how games end" icon={<Flag size={16} />}>
          {ins.terminations.total ? (
            <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-3">
              {(
                [
                  ['Wins', ins.terminations.wins, 'text-emerald-400'],
                  ['Losses', ins.terminations.losses, 'text-red-400'],
                  ['Draws', ins.terminations.draws, 'text-slate-300'],
                ] as const
              ).map(([label, bag, cls]) => {
                const total = Object.values(bag).reduce((a, b) => a + b, 0);
                return (
                  <div key={label}>
                    <div className={`text-sm font-bold ${cls}`}>
                      {label} <span className="font-normal text-slate-400">({total})</span>
                    </div>
                    <ul className="mt-1 flex flex-col gap-0.5 text-xs text-slate-400">
                      {Object.entries(bag)
                        .sort((a, b) => b[1] - a[1])
                        .map(([k, v]) => (
                          <li key={k} className="flex justify-between gap-2">
                            <span>{k}</span>
                            <span className="tabular-nums">{Math.round((v / total) * 100)}%</span>
                          </li>
                        ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Load your Chess.com games to see result breakdowns.</p>
          )}
          {ins.terminations.total > 0 && <p className="mt-2 text-xs text-slate-500">Across all {ins.terminations.total} loaded games.</p>}
        </Card>

        <Card title="Weakest openings" icon={<BookOpen size={16} />}>
          {ins.openings.length ? (
            <ul className="divide-y divide-ink-700">
              {ins.openings.slice(0, 6).map((o) => (
                <li key={`${o.color}${o.name}`} className="flex items-center gap-3 py-2">
                  <span className={`h-3 w-3 shrink-0 rounded-full ring-1 ring-slate-500 ${o.color === 'w' ? 'bg-white' : 'bg-ink-950'}`} title={o.color === 'w' ? 'White' : 'Black'} />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-200">{o.name}</span>
                  <span className="shrink-0 text-xs text-slate-400 tabular-nums">
                    {o.games}g · <span className={o.score < 0.45 ? 'text-red-400' : o.score > 0.55 ? 'text-emerald-400' : ''}>{Math.round(o.score * 100)}%</span>
                    {o.openingAccuracy != null && ` · ${o.openingAccuracy.toFixed(0)}% acc`}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No opening data yet.</p>
          )}
          <a href={routeHref({ name: 'openings' })} className="mt-2 inline-block text-xs font-semibold text-accent">
            Open the Opening Explorer →
          </a>
        </Card>

        <Card title="Missed tactics & big blunders" icon={<Crosshair size={16} />}>
          {ins.misses.length ? (
            <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
              {ins.misses.slice(0, 30).map((m) => (
                <li key={`${m.gameId}-${m.ply}`}>
                  <a href={routeHref({ name: 'review', id: m.gameId, ply: m.ply })} className="flex items-start gap-2 rounded-lg p-2 hover:bg-ink-700/50">
                    <ClassIcon cls={m.classification} size={18} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-slate-200">
                        {m.moveNumber}
                        {m.color === 'w' ? '.' : '...'}
                        {m.san} <span className="text-slate-500">vs {m.opponent}</span>
                        {m.bestSan && <span className="text-cls-best"> · best {m.bestSan}</span>}
                      </span>
                      <span className="line-clamp-2 block text-xs text-slate-400">{m.comment}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No missed tactics found — nice.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-xl bg-ink-800 px-3 py-2 ring-1 ring-ink-700">
      <div className="text-lg font-extrabold text-white tabular-nums">{value}</div>
      <div className="text-[11px] text-slate-400">{label}</div>
    </div>
  );
}

function Card({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="card min-w-0 p-3 sm:p-4">
      <h2 className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-200">
        <span className="text-accent">{icon}</span> {title}
      </h2>
      {children}
    </section>
  );
}

function TipCard({ tip }: { tip: Tip }) {
  const tone =
    tip.severity === 'high' ? 'border-l-red-500 bg-red-500/5' : tip.severity === 'medium' ? 'border-l-amber-400 bg-amber-400/5' : 'border-l-emerald-500 bg-emerald-500/5';
  return (
    <div className={`card border-l-4 p-3 ${tone}`}>
      <div className="font-bold text-slate-100">{tip.title}</div>
      <p className="mt-0.5 text-sm text-slate-300">{tip.text}</p>
    </div>
  );
}

function fmtSec(s: number | null): string {
  if (s == null) return '—';
  return s >= 60 ? `${(s / 60).toFixed(1)}m` : `${s.toFixed(1)}s`;
}

function TimeCard({ ins }: { ins: Insights }) {
  const t = ins.time;
  return (
    <Card title="Time management" icon={<Clock size={16} />}>
      {t.gamesWithClock === 0 ? (
        <p className="text-sm text-slate-500">No clock data yet — Chess.com live games include [%clk] times once analyzed (daily games are skipped).</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-4">
            <Mini label="Time trouble" value={`${t.timeTroubleGames}/${t.gamesWithClock}`} hint="games below 10% clock" />
            <Mini label="Errors in zeitnot" value={t.errorsTotalTimed ? `${Math.round((t.errorsUnderPressure / t.errorsTotalTimed) * 100)}%` : '—'} hint="of blunders/mistakes" />
            <Mini label="Lost w/ time left" value={t.lostWithTimeLeft.length} hint="> 50% clock" />
            <Mini label="Timeouts" value={t.timeoutLosses} hint="analyzed losses" />
          </div>
          <div className="grid grid-cols-1 gap-2 text-sm min-[420px]:grid-cols-2">
            <div className="rounded-lg bg-ink-900/60 p-2">
              <div className="text-xs text-slate-500">Avg time per move</div>
              <div className="mt-1 flex justify-between text-slate-300">
                <span>Opening</span>
                <span className="tabular-nums">{fmtSec(t.avgTimePerPhase.opening)}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Middlegame</span>
                <span className="tabular-nums">{fmtSec(t.avgTimePerPhase.middlegame)}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Endgame</span>
                <span className="tabular-nums">{fmtSec(t.avgTimePerPhase.endgame)}</span>
              </div>
            </div>
            <div className="rounded-lg bg-ink-900/60 p-2">
              <div className="text-xs text-slate-500">Clock vs quality</div>
              <div className="mt-1 flex justify-between text-slate-300">
                <span>Accuracy, low clock</span>
                <span className="tabular-nums">{t.accuracyLowClock != null ? `${t.accuracyLowClock.toFixed(0)}%` : '—'}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Accuracy, normal</span>
                <span className="tabular-nums">{t.accuracyNormalClock != null ? `${t.accuracyNormalClock.toFixed(0)}%` : '—'}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Time on errors / others</span>
                <span className="tabular-nums">
                  {fmtSec(t.avgTimeOnErrors)} / {fmtSec(t.avgTimeOnOthers)}
                </span>
              </div>
            </div>
          </div>
          {t.lostWithTimeLeft.length > 0 && (
            <div className="text-xs text-slate-400">
              Lost with time to spare:{' '}
              {t.lostWithTimeLeft.slice(0, 5).map((g, i) => (
                <span key={g.gameId}>
                  {i > 0 && ', '}
                  <a className="text-accent underline" href={routeHref({ name: 'review', id: g.gameId })}>
                    vs {g.opponent} ({Math.round(g.pctLeft)}% left)
                  </a>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Mini({ label, value, hint }: { label: string; value: ReactNode; hint: string }) {
  return (
    <div className="rounded-lg bg-ink-900/60 p-2">
      <div className="text-lg font-extrabold text-white tabular-nums">{value}</div>
      <div className="text-xs font-semibold text-slate-300">{label}</div>
      <div className="text-[11px] text-slate-500">{hint}</div>
    </div>
  );
}
