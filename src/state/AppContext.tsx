import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { fetchProfile, fetchRecentGames, fetchStats } from '../api/chesscom.ts';
import { analysisManager } from '../lib/analysisManager.ts';
import { analysesDb, gamesDb, loadSettings, saveSettings, type Settings } from '../lib/storage.ts';
import type { ChessComProfile, ChessComStats, GameAnalysis, StoredGame } from '../types.ts';

interface AppState {
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;

  username: string;
  profile: ChessComProfile | null;
  stats: ChessComStats | null;
  games: StoredGame[];
  loadingAccount: boolean;
  loadingGames: boolean;
  gamesProgress: { loaded: number; total: number } | null;
  accountError: string | null;
  archivesTotal: number;
  archivesLoaded: number;
  refreshInfo: { at: number; newCount: number } | null;
  connect: (username: string, force?: boolean) => Promise<void>;
  loadMoreGames: () => Promise<void>;
  disconnect: () => void;

  analyses: GameAnalysis[];
  analysesById: Map<string, GameAnalysis>;
  refreshAnalyses: () => Promise<void>;
  deleteAnalysis: (id: string) => Promise<void>;
  findGame: (id: string) => Promise<StoredGame | undefined>;
  rememberGame: (g: StoredGame) => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [username, setUsername] = useState('');
  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [stats, setStats] = useState<ChessComStats | null>(null);
  const [games, setGames] = useState<StoredGame[]>([]);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [loadingGames, setLoadingGames] = useState(false);
  const [gamesProgress, setGamesProgress] = useState<{ loaded: number; total: number } | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [archivesTotal, setArchivesTotal] = useState(0);
  const [archivesLoaded, setArchivesLoaded] = useState(0);
  const [refreshInfo, setRefreshInfo] = useState<{ at: number; newCount: number } | null>(null);
  const [analyses, setAnalyses] = useState<GameAnalysis[]>([]);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const refreshAnalyses = useCallback(async () => {
    const all = await analysesDb.all();
    all.sort((a, b) => (b.meta.endTime ?? b.createdAt) - (a.meta.endTime ?? a.createdAt));
    setAnalyses(all);
  }, []);

  useEffect(() => {
    void refreshAnalyses();
    return analysisManager.onDone(() => void refreshAnalyses());
  }, [refreshAnalyses]);

  const connect = useCallback(
    async (name: string, force = false) => {
      const u = name.trim();
      if (!u) return;
      const sameUser = username.toLowerCase() === u.toLowerCase();
      setLoadingAccount(true);
      setAccountError(null);
      if (!sameUser) setRefreshInfo(null);
      try {
        const [p, s] = await Promise.all([fetchProfile(u, force), fetchStats(u, force)]);
        setProfile(p);
        setStats(s);
        setUsername(p.username);
        updateSettings({ lastUsername: p.username });
        if (!sameUser) setGames([]);
        setLoadingGames(true);
        const res = await fetchRecentGames(p.username, 2, 0, (loaded, total) => setGamesProgress({ loaded, total }), force);
        setGames((prev) => {
          if (!sameUser || prev.length === 0) {
            if (force) setRefreshInfo({ at: Date.now(), newCount: res.games.length });
            return res.games;
          }
          const prevIds = new Set(prev.map((g) => g.meta.id));
          const newCount = res.games.filter((g) => !prevIds.has(g.meta.id)).length;
          if (force) setRefreshInfo({ at: Date.now(), newCount });
          const freshIds = new Set(res.games.map((g) => g.meta.id));
          return [...res.games, ...prev.filter((g) => !freshIds.has(g.meta.id))].sort((a, b) => (b.meta.endTime ?? 0) - (a.meta.endTime ?? 0));
        });
        setArchivesTotal(res.archivesTotal);
        setArchivesLoaded((prevLoaded) => (sameUser ? Math.max(prevLoaded, res.archivesLoaded) : res.archivesLoaded));
      } catch (e) {
        setAccountError((e as Error).message);
        if (!sameUser) {
          setProfile(null);
          setStats(null);
        }
      } finally {
        setLoadingAccount(false);
        setLoadingGames(false);
        setGamesProgress(null);
      }
    },
    [updateSettings, username],
  );

  const loadMoreGames = useCallback(async () => {
    if (!username || archivesLoaded >= archivesTotal) return;
    setLoadingGames(true);
    try {
      const res = await fetchRecentGames(username, 3, archivesLoaded, (loaded, total) => setGamesProgress({ loaded, total }));
      setGames((prev) => {
        const seen = new Set(prev.map((g) => g.meta.id));
        return [...prev, ...res.games.filter((g) => !seen.has(g.meta.id))].sort((a, b) => (b.meta.endTime ?? 0) - (a.meta.endTime ?? 0));
      });
      setArchivesLoaded(res.archivesLoaded);
    } catch (e) {
      setAccountError((e as Error).message);
    } finally {
      setLoadingGames(false);
      setGamesProgress(null);
    }
  }, [username, archivesLoaded, archivesTotal]);

  const disconnect = useCallback(() => {
    setUsername('');
    setProfile(null);
    setStats(null);
    setGames([]);
    setArchivesLoaded(0);
    setArchivesTotal(0);
    setRefreshInfo(null);
    updateSettings({ lastUsername: '' });
  }, [updateSettings]);

  // Auto-reconnect the last account (served from the IndexedDB cache when fresh).
  useEffect(() => {
    if (settings.lastUsername) void connect(settings.lastUsername);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const analysesById = useMemo(() => new Map(analyses.map((a) => [a.id, a])), [analyses]);

  const findGame = useCallback(
    async (id: string) => {
      const inList = games.find((g) => g.meta.id === id);
      if (inList) return inList;
      const a = analysesById.get(id) ?? (await analysesDb.get(id));
      if (a) return { meta: a.meta, pgn: a.pgn };
      return gamesDb.get(id);
    },
    [games, analysesById],
  );

  const rememberGame = useCallback(async (g: StoredGame) => {
    await gamesDb.put(g);
  }, []);

  const deleteAnalysis = useCallback(
    async (id: string) => {
      await analysesDb.delete(id);
      await refreshAnalyses();
    },
    [refreshAnalyses],
  );

  const value: AppState = {
    settings,
    updateSettings,
    username,
    profile,
    stats,
    games,
    loadingAccount,
    loadingGames,
    gamesProgress,
    accountError,
    archivesTotal,
    archivesLoaded,
    refreshInfo,
    connect,
    loadMoreGames,
    disconnect,
    analyses,
    analysesById,
    refreshAnalyses,
    deleteAnalysis,
    findGame,
    rememberGame,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside AppProvider');
  return v;
}

/** Re-renders whenever the analysis queue changes. */
export function useAnalysisQueue() {
  useSyncExternalStore(
    (cb) => analysisManager.subscribe(cb),
    analysisManager.getVersion,
  );
  return analysisManager;
}

// ---------------------------------------------------------------------------
// Minimal hash router: #/  #/review/:id  #/openings  #/insights
// ---------------------------------------------------------------------------
export type Route =
  | { name: 'home' }
  | { name: 'review'; id: string; ply?: number }
  | { name: 'openings' }
  | { name: 'insights' };

function parseHash(): Route {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'review' && parts[1]) {
    const ply = new URLSearchParams(query ?? '').get('ply');
    return { name: 'review', id: decodeURIComponent(parts[1]), ply: ply ? parseInt(ply, 10) : undefined };
  }
  if (parts[0] === 'openings') return { name: 'openings' };
  if (parts[0] === 'insights') return { name: 'insights' };
  return { name: 'home' };
}

export function routeHref(r: Route): string {
  switch (r.name) {
    case 'review':
      return `#/review/${encodeURIComponent(r.id)}${r.ply !== undefined ? `?ply=${r.ply}` : ''}`;
    case 'openings':
      return '#/openings';
    case 'insights':
      return '#/insights';
    default:
      return '#/';
  }
}

export function navigate(r: Route) {
  window.location.hash = routeHref(r);
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash());
  useEffect(() => {
    const on = () => {
      setRoute(parseHash());
      window.scrollTo({ top: 0 });
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
