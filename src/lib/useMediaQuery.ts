import { useEffect, useState } from 'react';

/** Reactive matchMedia. Unsupported queries (e.g. viewport segments on most browsers) resolve to false. */
export function useMediaQuery(query: string): boolean {
  const get = () => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    try {
      return window.matchMedia(query).matches;
    } catch {
      return false;
    }
  };
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia(query);
    } catch {
      return;
    }
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener?.('change', on);
    return () => mql.removeEventListener?.('change', on);
  }, [query]);
  return matches;
}

/** Layout flags shared by the review / drill screens. */
export function useLayout() {
  const isPhone = useMediaQuery('(max-width: 767px)');
  const isWide = useMediaQuery('(min-width: 1024px)');
  const isLandscapePhone = useMediaQuery('(orientation: landscape) and (max-height: 540px)');
  const isDualH = useMediaQuery('(horizontal-viewport-segments: 2)');
  const isDualV = useMediaQuery('(vertical-viewport-segments: 2)');
  const isDual = isDualH || isDualV;
  return {
    isPhone,
    isWide,
    isLandscapePhone,
    isDualH,
    isDualV,
    isDual,
    /** Panels stacked side-by-side → show all sections, no tabs. */
    sideBySide: (isWide || isDualH) && !isLandscapePhone,
    /** Fixed bottom control bar (phones in portrait). */
    bottomControls: isPhone && !isLandscapePhone && !isDual,
  };
}
