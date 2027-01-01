import { BookOpen, Calendar, Dumbbell, GitBranch, Loader2, TrendingDown, TrendingUp, UserRound } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { EmptyState } from '../components/ui.tsx';
import { WdlBar, WdlText } from '../components/WdlBar.tsx';
import { detectPlayer } from '../lib/insights.ts';
import { buildRepertoire, formatLine, type OpeningStat } from '../lib/openingTree.ts';
import { useApp } from '../state/AppContext.tsx';
import type { Color, TimeClass } from '../types.ts';
import { TIME_CLASS_ICON } from './HomeView.tsx';
import { DrillPanel } from './openings/DrillPanel.tsx';
import { ExplorerPanel } from './openings/ExplorerPanel.tsx';

type Tab = 'repertoire' | 'explorer' | 'drill';

export function OpeningsView() {
  const app = useApp();
  const [color, setColor] = useState<Color>('w');
  const [tc, setTc] = useState<TimeClass | 'all'>('all');
  const [tab, setTab] = useState<Tab>('repertoire');
  const [explorerPath, setExplorerPath] = useState<string[]>([]);
  const [drillOpening, setDrillOpening] = useState<OpeningStat | null>(null);
  const [drillKey, setDrillKey] = useState(0);

  const games = useDeferredValue(app.games);
  // Connected account, else the player who appears most in pasted / analyzed PGNs.
  const player = useMemo(() => detectPlayer(app.analyses, app.username), [app.analyses, app.username]);
  const rep = useMemo(
    () => (player ? buildRepertoire(games, app.analyses, player, { timeClass: tc }) : null),
    [games, app.analyses, player, tc],
  );

  if (!player) {
    return (
      <EmptyState icon={<UserRound size={28} />} title="Connect your Chess.com account">
        The Opening Explorer is built from your own games. Enter your username on the{' '}
        <a href="#/" className="font-semibold text-accent underline">
          Games
        </a>{' '}
        tab to load them (or paste several PGNs of the same player).
      </EmptyState>
    );
  }

  if (!rep || (rep.games.length === 0 && (app.loadingGames || app.loadingAccount))) {
    return (
      <div className="flex items-center justify-center gap-2 py-20 text-slate-400">
        <Loader2 className="animate-spin" size={20} /> Loading your games…
      </div>
    );
  }

  const openings = rep.openings[color];
  const startDrill = (o: OpeningStat | null) => {
    setDrillOpening(o);
    setDrillKey((k) => k + 1);
    setTab('drill');
  };
  const explore = (line: string[]) => {
    setExplorerPath(line);
    setTab('explorer');
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto flex items-center gap-2 text-xl font-extrabold tracking-tight text-white sm:text-2xl">
          <BookOpen size={22} className="text-accent" /> Opening Explorer
        </h1>
        <div className="flex rounded-xl bg-ink-800 p-1 ring-1 ring-ink-700" role="tablist" aria-label="Your colour">
          {(['w', 'b'] as Color[]).map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={color === c}
              onClick={() => setColor(c)}
              className={`flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${color === c ? 'bg-ink-600 text-white' : 'text-slate-400'}`}
            >
              <span className={`h-3.5 w-3.5 rounded-full ring-1 ring-slate-500 ${c === 'w' ? 'bg-white' : 'bg-ink-950'}`} />
              {c === 'w' ? 'White' : 'Black'}
            </button>
          ))}
        </div>
      </div>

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
        <span className="flex shrink-0 items-center px-2 text-xs text-slate-500">
          {player} · {rep.games.length} games{app.username ? ` · ${app.archivesLoaded}/${app.archivesTotal} months loaded` : ''}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1 rounded-xl bg-ink-800 p-1 ring-1 ring-ink-700 sm:inline-grid sm:w-auto sm:self-start" role="tablist">
        {(
          [
            ['repertoire', 'Repertoire', BookOpen],
            ['explorer', 'Explorer', GitBranch],
            ['drill', 'Drill', Dumbbell],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold ${tab === key ? 'bg-accent text-ink-950' : 'text-slate-300'}`}
          >
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>

      {rep.games.length === 0 ? (
        <EmptyState icon={<BookOpen size={28} />} title="No games for this filter">
          Try another time control, or load older months from the Games tab.
        </EmptyState>
      ) : tab === 'repertoire' ? (
        <RepertoirePanel
          openings={openings}
          best={rep.best}
          worst={rep.worst}
          minGames={rep.minGames}
          color={color}
          onExplore={explore}
          onDrill={startDrill}
        />
      ) : tab === 'explorer' ? (
        <ExplorerPanel tree={rep.trees[color]} color={color} path={explorerPath} onPath={setExplorerPath} />
      ) : (
        <DrillPanel
          key={`${drillKey}-${color}`}
          tree={rep.trees[color]}
          color={color}
          opening={drillOpening?.color === color ? drillOpening : null}
          openings={openings}
          onPickOpening={startDrill}
        />
      )}
    </div>
  );
}

function pct(x: number) {
  return `${Math.round(x * 100)}%`;
}

function HighlightCard({ o, kind, color }: { o: OpeningStat | null; kind: 'best' | 'worst'; color: Color }) {
  const good = kind === 'best';
  const Icon = good ? TrendingUp : TrendingDown;
  return (
    <div className={`card flex min-w-0 flex-col gap-1.5 p-3 ring-1 ${good ? 'ring-emerald-500/30' : 'ring-red-500/30'}`}>
      <div className={`flex items-center gap-1.5 text-xs font-bold tracking-wide uppercase ${good ? 'text-emerald-400' : 'text-red-400'}`}>
        <Icon size={14} /> {good ? 'Best' : 'Worst'} as {color === 'w' ? 'White' : 'Black'}
      </div>
      {o ? (
        <>
          <div className="truncate font-bold text-slate-100" title={o.name}>
            {o.name}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span>{o.games} games</span>
            <span className="font-semibold text-slate-200">{pct(o.score)} score</span>
            {o.avgAccuracy != null && <span>{o.avgAccuracy.toFixed(1)}% acc</span>}
          </div>
          <WdlBar wins={o.wins} draws={o.draws} losses={o.losses} />
        </>
      ) : (
        <p className="text-sm text-slate-500">Not enough games yet.</p>
      )}
    </div>
  );
}

function RepertoirePanel({
  openings,
  best,
  worst,
  minGames,
  color,
  onExplore,
  onDrill,
}: {
  openings: OpeningStat[];
  best: Record<Color, OpeningStat | null>;
  worst: Record<Color, OpeningStat | null>;
  minGames: number;
  color: Color;
  onExplore: (line: string[]) => void;
  onDrill: (o: OpeningStat) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const chartData = openings.slice(0, 8).map((o) => ({
    name: o.name.length > 22 ? `${o.name.slice(0, 21)}…` : o.name,
    full: o.name,
    Wins: o.wins,
    Draws: o.draws,
    Losses: o.losses,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
        <HighlightCard o={best.w} kind="best" color="w" />
        <HighlightCard o={worst.w} kind="worst" color="w" />
        <HighlightCard o={best.b} kind="best" color="b" />
        <HighlightCard o={worst.b} kind="worst" color="b" />
      </div>
      <p className="-mt-2 text-xs text-slate-500">Best / worst use score (wins + ½ draws) among openings with at least {minGames} games.</p>

      <div className="split-2">
        <section className="card p-3 sm:p-4">
          <h2 className="mb-2 text-sm font-bold text-slate-200">Results by opening ({color === 'w' ? 'White' : 'Black'})</h2>
          <div style={{ height: Math.max(180, chartData.length * 34 + 50) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical" margin={{ left: 0, right: 8, top: 4, bottom: 4 }}>
                <CartesianGrid horizontal={false} stroke="#2a3140" />
                <XAxis type="number" allowDecimals={false} tick={{ fill: '#94a3b8', fontSize: 11 }} stroke="#3b4456" />
                <YAxis type="category" dataKey="name" width={118} tick={{ fill: '#cbd5e1', fontSize: 11 }} stroke="#3b4456" />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.04)' }}
                  contentStyle={{ background: '#151a23', border: '1px solid #2a3140', borderRadius: 8, fontSize: 12 }}
                  labelFormatter={(_l, p) => (p?.[0]?.payload as { full?: string } | undefined)?.full ?? ''}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Wins" stackId="a" fill="#10b981" isAnimationActive={false} />
                <Bar dataKey="Draws" stackId="a" fill="#94a3b8" isAnimationActive={false} />
                <Bar dataKey="Losses" stackId="a" fill="#ef4444" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="card flex flex-col p-0">
          <h2 className="px-3 pt-3 text-sm font-bold text-slate-200 sm:px-4">Opening tree</h2>
          <ul className="mt-2 divide-y divide-ink-700">
            {openings.map((o) => {
              const open = expanded === o.key;
              return (
                <li key={o.key} className="px-3 py-2.5 sm:px-4">
                  <button className="flex w-full min-w-0 items-center gap-3 text-left" onClick={() => setExpanded(open ? null : o.key)} aria-expanded={open}>
                    <span className="w-10 shrink-0 font-mono text-xs text-slate-500">{o.eco || '—'}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-100">{o.name}</span>
                      <span className="mt-1 flex items-center gap-2">
                        <WdlBar wins={o.wins} draws={o.draws} losses={o.losses} className="max-w-[9rem]" />
                        <WdlText wins={o.wins} draws={o.draws} losses={o.losses} />
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs text-slate-400">
                      <span className="block font-semibold text-slate-200 tabular-nums">{o.games}</span>
                      {o.avgAccuracy != null ? `${o.avgAccuracy.toFixed(0)}%` : '—'}
                    </span>
                  </button>
                  {open && (
                    <div className="mt-2 flex flex-col gap-2 pl-13">
                      <p className="font-mono text-xs break-words text-slate-400">{formatLine(o.line)}</p>
                      {o.variations.length > 1 && (
                        <ul className="flex flex-col gap-1 text-xs text-slate-400">
                          {o.variations.slice(0, 6).map((v) => (
                            <li key={v.name} className="flex justify-between gap-2">
                              <span className="truncate">{v.name}</span>
                              <span className="shrink-0 tabular-nums">
                                {v.games} · {pct(v.score)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap gap-2">
                        <button className="btn btn-ghost" onClick={() => onExplore(o.line)}>
                          <GitBranch size={15} /> Explore
                        </button>
                        <button className="btn btn-primary" onClick={() => onDrill(o)}>
                          <Dumbbell size={15} /> Drill this line
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
