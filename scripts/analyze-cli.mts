// Dev harness: runs the real review pipeline in Node with the Stockfish WASM engine.
// Usage: node scripts/analyze-cli.mts [sampleKey|path.pgn] [depth]
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { analyzeGame, type Evaluator } from '../src/lib/analyze.ts';
import { metaFromPgn } from '../src/lib/pgn.ts';
import { SAMPLE_GAMES } from '../src/data/sampleGames.ts';
import { parseInfoLine, type EngineLine } from '../src/engine/stockfish.ts';

const require = createRequire(import.meta.url);
const arg = process.argv[2] ?? 'opera';
const depth = parseInt(process.argv[3] ?? '12', 10);
const pgn = existsSync(arg) ? readFileSync(arg, 'utf8') : SAMPLE_GAMES.find((g) => g.key === arg)!.pgn;

let pending: ((l: string) => void) | null = null;
const engine = require('stockfish')('lite-single', (line: string) => pending?.(line));
const send = (c: string) => engine.processCommand(c);
await new Promise<void>((res) => { pending = (l) => { if (l === 'readyok') res(); }; send('uci'); send('isready'); });

let mpv = 0;
const evaluator: Evaluator = (fen, { depth, multiPV }) => new Promise((resolve) => {
  const lines = new Map<number, EngineLine>(); let max = 0;
  pending = (l) => {
    const info = parseInfoLine(l);
    if (info && !info.bound) { lines.set(info.multipv, info); max = Math.max(max, info.depth); }
    if (l.startsWith('bestmove')) resolve({ lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv), depth: max });
  };
  if (mpv !== multiPV) { send(`setoption name MultiPV value ${multiPV}`); mpv = multiPV; }
  send(`position fen ${fen}`); send(`go depth ${depth}`);
});

const { meta } = metaFromPgn(pgn, 'sample');
const t = Date.now();
const a = await analyzeGame(meta, pgn, { depth, evaluator });
console.log(`analyzed ${a.moves.length} plies in ${Date.now() - t}ms @depth ${depth}; opening: ${a.opening?.eco} ${a.opening?.name}`);
for (const m of a.moves) {
  console.log(`${String(m.ply).padStart(3)} ${m.color === 'w' ? m.moveNumber + '.' : m.moveNumber + '...'}${m.san.padEnd(7)} ${m.classification.padEnd(10)} loss=${m.loss.toFixed(1).padStart(5)} acc=${m.accuracy.toFixed(0).padStart(3)} best=${(m.bestSan ?? '').padEnd(6)} gap=${m.secondBestGap?.toFixed(1) ?? '-'} swing=${m.materialSwing} ${m.phase[0]} | ${m.comment}`);
}
for (const s of ['white', 'black'] as const) {
  const x = a[s];
  console.log(s, 'acc', x.accuracy.toFixed(1), 'est', x.estimatedRating, 'phase', JSON.stringify(x.phaseAccuracy, (_, v) => typeof v === 'number' ? +v.toFixed(1) : v), JSON.stringify(x.counts));
}
process.exit(0);
