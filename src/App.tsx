import { useEffect, useState } from 'react';
import { AppShell } from './components/AppShell.tsx';
import { useRoute } from './state/AppContext.tsx';
import { HomeView } from './views/HomeView.tsx';
import { InsightsView } from './views/InsightsView.tsx';
import { OpeningsView } from './views/OpeningsView.tsx';
import { ReviewView } from './views/ReviewView.tsx';

const LAST_REVIEW_KEY = 'chess-analyzer:last-review';

export function App() {
  const route = useRoute();
  const [lastReviewId, setLastReviewId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_REVIEW_KEY);
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (route.name !== 'review') return;
    setLastReviewId(route.id);
    try {
      localStorage.setItem(LAST_REVIEW_KEY, route.id);
    } catch {
      /* storage unavailable (private mode) */
    }
  }, [route]);

  let view;
  switch (route.name) {
    case 'review':
      view = <ReviewView key={route.id} id={route.id} initialPly={route.ply} />;
      break;
    case 'openings':
      view = <OpeningsView />;
      break;
    case 'insights':
      view = <InsightsView />;
      break;
    default:
      view = <HomeView />;
  }

  return (
    <AppShell route={route} lastReviewId={lastReviewId}>
      {view}
    </AppShell>
  );
}
