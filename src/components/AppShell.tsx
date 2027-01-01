import { BarChart3, BookOpen, Crown, Home, Microscope } from 'lucide-react';
import type { ReactNode } from 'react';
import { routeHref, useAnalysisQueue, useApp, type Route } from '../state/AppContext.tsx';

const NAV: { name: Route['name']; label: string; icon: typeof Home; href: string }[] = [
  { name: 'home', label: 'Games', icon: Home, href: '#/' },
  { name: 'review', label: 'Review', icon: Microscope, href: '' },
  { name: 'openings', label: 'Openings', icon: BookOpen, href: '#/openings' },
  { name: 'insights', label: 'Coach', icon: BarChart3, href: '#/insights' },
];

export function AppShell({ route, children, lastReviewId }: { route: Route; children: ReactNode; lastReviewId: string | null }) {
  const { profile } = useApp();
  const queue = useAnalysisQueue();
  const active = queue.activeCount;
  const items = NAV.filter((n) => n.name !== 'review' || lastReviewId);
  const hrefFor = (n: (typeof NAV)[number]) => (n.name === 'review' && lastReviewId ? routeHref({ name: 'review', id: lastReviewId }) : n.href);
  // On phones the review screen owns the bottom edge (move controls), so the tab bar hides there.
  const hideBottomNav = route.name === 'review';

  return (
    <div className="app-shell flex flex-col">
      <header className="safe-top sticky top-0 z-40 border-b border-ink-700/80 bg-ink-900/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1500px] items-center gap-3 px-3 sm:px-5">
          <a href="#/" className="flex items-center gap-2 font-extrabold tracking-tight text-slate-100">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-ink-950">
              <Crown size={18} strokeWidth={2.5} />
            </span>
            <span className="hidden min-[380px]:inline">Chess Coach</span>
          </a>
          <nav className="ml-4 hidden items-center gap-1 md:flex">
            {items.map((n) => {
              const Icon = n.icon;
              const on = route.name === n.name;
              return (
                <a
                  key={n.name}
                  href={hrefFor(n)}
                  className={`flex h-10 items-center gap-2 rounded-lg px-3 text-sm font-semibold transition-colors ${on ? 'bg-ink-700 text-white' : 'text-slate-400 hover:bg-ink-800 hover:text-slate-200'}`}
                >
                  <Icon size={17} />
                  {n.label}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            {active > 0 && (
              <span className="flex items-center gap-1.5 rounded-full bg-ink-700 px-2.5 py-1 text-xs font-semibold text-slate-300" title="Games in the analysis queue">
                <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
                Analyzing {active}
              </span>
            )}
            {profile && (
              <a href="#/" className="flex items-center gap-2 rounded-full bg-ink-800 py-1 pr-3 pl-1 text-sm font-semibold text-slate-200">
                {profile.avatar ? (
                  <img src={profile.avatar} alt="" className="h-7 w-7 rounded-full object-cover" />
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink-600 text-xs">{profile.username[0]?.toUpperCase()}</span>
                )}
                <span className="hidden max-w-[10rem] truncate sm:inline">{profile.username}</span>
              </a>
            )}
          </div>
        </div>
      </header>

      <main className={`mx-auto w-full max-w-[1500px] flex-1 px-3 pt-3 sm:px-5 sm:pt-5 ${hideBottomNav ? '' : 'pb-nav'}`} style={{ ['--page-px' as string]: '0.75rem' }}>
        {children}
      </main>

      {!hideBottomNav && (
        <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-ink-700 bg-ink-900/95 backdrop-blur md:hidden">
          <div className="mx-auto flex max-w-lg" style={{ height: 'var(--bottom-nav-h)' }}>
            {items.map((n) => {
              const Icon = n.icon;
              const on = route.name === n.name;
              return (
                <a
                  key={n.name}
                  href={hrefFor(n)}
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold ${on ? 'text-accent' : 'text-slate-400'}`}
                >
                  <Icon size={22} />
                  {n.label}
                </a>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}
