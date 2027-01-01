# Chess Coach — Client-Side Game Review, Opening Explorer & Personal Coach

A full-featured, 100% client-side chess analysis and coaching web application built with **React**, **TypeScript**, **Tailwind CSS**, **chess.js**, **react-chessboard**, **Recharts**, and an in-browser **Stockfish 19 WebAssembly** engine.

No backend or API keys are required, and no `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy` headers are needed — the app uses the single-threaded Stockfish lite WASM build (`stockfish-19-lite-single.js/.wasm`) in dedicated Web Workers so it deploys cleanly to any static host.

---

## Features

### 1. Chess.com Account Sync & PGN Loader
- Connects directly to the public read-only Chess.com Published Data API (`https://api.chess.com/pub`):
  - Player profile (`/player/{username}`) & Rapid / Blitz / Bullet / Daily stats (`/player/{username}/stats`).
  - Monthly game archives (`/player/{username}/games/{YYYY}/{MM}`) sorted newest-first with filters for time control, result, color, and opponent/opening search.
- IndexedDB caching for past monthly archives, game PGNs, and completed engine analyses so previously reviewed games open instantaneously across reloads.
- **Paste PGN / Upload `.pgn`** modal and three built-in annotated classics (*The Opera Game*, *Kasparov's Immortal*, *The Game of the Century*) for immediate offline testing.

### 2. Chess.com-Style Game Review
- **Two-pass Stockfish MultiPV pipeline** (`MultiPV 2`, configurable depth 10–18, default depth 12) running asynchronously with live progress and priority pre-emption over background batch jobs.
- **Win% & Accuracy Math:**
  - Centipawn → Win%: `50 + 50 * (2 / (1 + exp(-0.00368208 * cp)) - 1)`
  - Move Accuracy: `clamp(0, 100, 103.1668 * exp(-0.04354 * loss) - 3.1669)`
  - Side Game Accuracy: 50/50 blend of arithmetic mean and floored harmonic mean over non-book moves.
  - Calibrated **Estimated Game Rating** combining game accuracy, actual rating anchor, phase performance, and error rate.
- **10 Move Classifications** with distinct icons, square badges, and SVG board arrows:
  `Book`, `Brilliant (!!)`, `Great (!)`, `Best`, `Excellent`, `Good`, `Inaccuracy (?!)`, `Mistake (?)`, `Miss (×)`, and `Blunder (??)`.
- **Natural-language Coach Explanations**, **Show Best Line** animated PV playback, interactive **Advantage Graph** (click/tap to jump), Web Audio move/capture/check sounds, and interactive **Retry Mistakes** mode graded live by Stockfish.

### 3. Opening Explorer & Repertoire Drill
- Aggregates loaded games into a per-color **Opening Repertoire** using a built-in 233-line ECO opening book (`src/data/openings.ts`) with transposition-aware position indexing.
- Highlights **Best** and **Worst** openings for White and Black, with stacked W/D/L charts and average accuracy per line.
- **Interactive Tree Explorer** with live Stockfish MultiPV evaluation and book continuations.
- **Opening Drill Mode:** steps through your repertoire where the opponent plays your opponents' most frequent replies (falling back to book/Stockfish) and grades your moves live, drawing the top engine move and your usual repertoire move whenever you deviate.

### 4. Personal Coach / Insights Dashboard
- Generates prioritized, data-backed coaching notes across all analyzed games:
  - Accuracy & Estimated Rating trend over time.
  - Accuracy breakdown by game phase (Opening / Middlegame / Endgame) and time class (Bullet / Blitz / Rapid / Daily).
  - Error frequency histogram by move number (e.g., moves `21–30`).
  - **Time-management analysis** parsed from `[%clk ...]` PGN comments: time-trouble rate (`<10%` clock), errors in zeitnot, losses with `>50%` time remaining, average time per move by phase, and accuracy under low vs. normal clock.
  - Result & termination breakdown, weakest openings, and deep links to missed tactics and blunders (`#/review/:id?ply=N`).

### 5. Mobile, iPhone & Dual-Screen / Foldable Layouts
- **Mobile-first responsive UI:** `100dvh` sizing, iOS notch / Dynamic Island / home-indicator safe-area insets (`viewport-fit=cover` + `env(safe-area-inset-*)`), `>=44px` touch targets, tap-to-move + drag-to-move with legal-move indicators, swipe board navigation, and a thumb-friendly fixed bottom bar down to `320px` widths.
- **Phone Landscape (`max-height: 540px`):** height-fitted board on the left with scrollable controls, advantage graph, and coach tabs on the right.
- **Dual-Screen & Foldables (`horizontal-viewport-segments: 2` / `vertical-viewport-segments: 2`):** places the board on one screen segment and the coach/explorer panel on the other while keeping content clear of the hinge (`env(viewport-segment-*)`).

---

## Getting Started

```bash
npm install
npm run dev
```

`postinstall`, `predev`, and `prebuild` automatically run `scripts/copy-stockfish.mjs` to copy `stockfish-19-lite-single.js` and `stockfish-19-lite-single.wasm` from `node_modules/stockfish/bin/` into `public/stockfish/`.

### Scripts
- `npm run dev` — Copy Stockfish WASM assets and start the Vite dev server.
- `npm run build` — Copy Stockfish assets, type-check (`tsc -b`), and build production static bundle to `dist/`.
- `npm run typecheck` — Run TypeScript project references check (`tsc -b`).
- `npm run preview` — Preview the production build locally.
- `node scripts/analyze-cli.mts [opera|kasparov-topalov|byrne-fischer|path.pgn] [depth]` — Run the full Stockfish review pipeline from Node.js for CLI verification.

---

## Architecture

```text
src/
  api/chesscom.ts          # Chess.com Published Data API client + IndexedDB archive cache
  data/openings.ts         # Built-in 233-line ECO opening book
  data/sampleGames.ts      # Annotated classic sample games
  engine/stockfish.ts      # Dedicated Web Worker UCI controller (queueing, MultiPV, abort/cancel)
  lib/
    analyze.ts             # Two-step MultiPV game review pipeline
    analysisManager.ts     # Persistent background analysis queue with priority pre-emption
    classify.ts            # Win% loss, net material sacrifice & tactical uniqueness classifier
    explain.ts             # Natural-language coach move explanations
    insights.ts            # Cross-game phase, blunder-bucket & [%clk] time-management analytics
    metrics.ts             # Logistic Win%, Move/Game Accuracy & Estimated Game Rating math
    openingBook.ts         # FEN position-keyed opening book & transposition detector
    openingTree.ts         # Per-color repertoire aggregation & move tree builder
    pgn.ts                 # PGN + [%clk] parser & time-control classifier
    storage.ts             # IndexedDB + localStorage persistence layer
    tryMove.ts             # Interactive single-move Stockfish grader (Retry & Drill modes)
    useMediaQuery.ts       # Viewport & dual-screen segment layout hooks
  components/              # Board, EvalBar, EvalGraph, MoveList, PlayerStrip, SummaryCard, AppShell
  views/                   # HomeView, ReviewView, OpeningsView (+ Explorer/Drill), InsightsView
```

## License Note

Stockfish is distributed under the **GNU General Public License v3 (GPL-3.0)** via the [`stockfish`](https://www.npmjs.com/package/stockfish) package.