// Copies the single-threaded "lite" Stockfish WASM build from node_modules into
// public/stockfish so it can be loaded as a dedicated Web Worker from any static
// host (no COOP/COEP headers required).
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'stockfish', 'bin');
const dest = join(root, 'public', 'stockfish');
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];

if (!existsSync(src)) {
  console.warn('[copy-stockfish] stockfish package not installed yet; skipping.');
  process.exit(0);
}
mkdirSync(dest, { recursive: true });
for (const f of files) {
  copyFileSync(join(src, f), join(dest, f));
}
console.log(`[copy-stockfish] copied ${files.join(', ')} -> public/stockfish/`);
