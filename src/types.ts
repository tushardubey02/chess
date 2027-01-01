export type Color = 'w' | 'b';
export type Side = 'white' | 'black';
export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily' | 'classical' | 'unknown';
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';
export type Phase = 'opening' | 'middlegame' | 'endgame';

export type Classification =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'miss'
  | 'blunder';

export interface PlayerInfo {
  username: string;
  rating?: number;
  /** Chess.com result code, e.g. "win", "resigned", "timeout", "checkmated". */
  resultCode?: string;
}

export interface GameMeta {
  id: string;
  source: 'chesscom' | 'pgn' | 'sample';
  url?: string;
  white: PlayerInfo;
  black: PlayerInfo;
  result: GameResult;
  timeClass: TimeClass;
  timeControl?: string;
  /** Epoch milliseconds. */
  endTime?: number;
  eco?: string;
  ecoUrl?: string;
  openingName?: string;
  termination?: string;
  rated?: boolean;
  /** Chess.com's own accuracies (only present if the game was reviewed on chess.com). */
  chesscomAccuracy?: { white: number; black: number };
  event?: string;
}

export interface StoredGame {
  meta: GameMeta;
  pgn: string;
}

export interface PositionEval {
  fen: string;
  depth: number;
  /** MultiPV lines sorted by multipv index. Side-to-move perspective. */
  lines: { uci: string; san: string; cp: number | null; mate: number | null; pv: string[]; pvSan: string[] }[];
  terminal?: 'checkmate' | 'stalemate' | 'draw';
  /** Bounded centipawns from White's perspective (mates mapped to ±MATE_CP). */
  whiteCp: number;
  /** Mate distance from White's perspective (positive = White mates), or null. */
  whiteMate: number | null;
}

export interface MoveAnalysis {
  ply: number; // 1-based
  moveNumber: number;
  color: Color;
  san: string;
  uci: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  isCapture: boolean;
  isCheck: boolean;
  fenBefore: string;
  fenAfter: string;
  classification: Classification;
  /** Win% from the mover's perspective. */
  winBefore: number;
  winAfter: number;
  loss: number;
  accuracy: number;
  bestUci: string | null;
  bestSan: string | null;
  bestPvSan: string[];
  secondBestGap: number | null;
  phase: Phase;
  /** Seconds remaining on mover's clock after the move (from [%clk]). */
  clock?: number;
  timeSpent?: number;
  comment: string;
  opening?: { eco: string; name: string };
  /** Material balance (mover perspective) change along the engine line after this move. */
  materialSwing: number;
  isSacrifice: boolean;
}

export interface SideSummary {
  accuracy: number;
  estimatedRating: number;
  phaseAccuracy: Record<Phase, number | null>;
  counts: Record<Classification, number>;
  moves: number;
}

export interface GameAnalysis {
  id: string;
  version: number;
  meta: GameMeta;
  pgn: string;
  depth: number;
  createdAt: number;
  initialFen: string;
  positions: PositionEval[];
  moves: MoveAnalysis[];
  white: SideSummary;
  black: SideSummary;
  opening?: { eco: string; name: string; plies: number };
  timeControl?: { base: number; increment: number } | null;
}

export interface ChessComProfile {
  username: string;
  name?: string;
  avatar?: string;
  title?: string;
  joined?: number;
  last_online?: number;
  status?: string;
  country?: string;
  url?: string;
  followers?: number;
  league?: string;
}

export interface RatingRecord {
  rating: number | null;
  best: number | null;
  win: number;
  loss: number;
  draw: number;
}

export type ChessComStats = Partial<Record<'rapid' | 'blitz' | 'bullet' | 'daily', RatingRecord>>;
