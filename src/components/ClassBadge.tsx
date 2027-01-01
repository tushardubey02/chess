import { BookOpen, Check, Star, ThumbsUp } from 'lucide-react';
import type { Classification } from '../types.ts';

export const CLASS_META: Record<Classification, { label: string; color: string; symbol: string; short: string }> = {
  brilliant: { label: 'Brilliant', color: '#1baca6', symbol: '!!', short: '!!' },
  great: { label: 'Great', color: '#5c8bb0', symbol: '!', short: '!' },
  best: { label: 'Best', color: '#81b64c', symbol: '★', short: '★' },
  excellent: { label: 'Excellent', color: '#96bc4b', symbol: '👍', short: 'Ex' },
  good: { label: 'Good', color: '#77915f', symbol: '✓', short: '✓' },
  book: { label: 'Book', color: '#a88865', symbol: '📖', short: 'Bk' },
  inaccuracy: { label: 'Inaccuracy', color: '#f7c631', symbol: '?!', short: '?!' },
  mistake: { label: 'Mistake', color: '#e6912c', symbol: '?', short: '?' },
  miss: { label: 'Miss', color: '#ff7769', symbol: '×', short: '×' },
  blunder: { label: 'Blunder', color: '#ca3431', symbol: '??', short: '??' },
};

/** Round classification icon (used on the board, move list and summaries). */
export function ClassIcon({ cls, size = 18, className = '' }: { cls: Classification; size?: number; className?: string }) {
  const meta = CLASS_META[cls];
  const iconSize = Math.round(size * 0.62);
  let inner: React.ReactNode;
  switch (cls) {
    case 'best':
      inner = <Star size={iconSize} fill="currentColor" strokeWidth={0} />;
      break;
    case 'excellent':
      inner = <ThumbsUp size={iconSize} fill="currentColor" strokeWidth={1.5} />;
      break;
    case 'good':
      inner = <Check size={iconSize} strokeWidth={3.5} />;
      break;
    case 'book':
      inner = <BookOpen size={iconSize} strokeWidth={2.5} />;
      break;
    default:
      inner = (
        <span style={{ fontSize: size * (meta.symbol.length > 1 ? 0.5 : 0.62), lineHeight: 1, letterSpacing: '-0.04em' }} className="font-black">
          {meta.symbol}
        </span>
      );
  }
  return (
    <span
      title={meta.label}
      aria-label={meta.label}
      className={`inline-flex shrink-0 items-center justify-center rounded-full text-white shadow-[0_1px_2px_rgba(0,0,0,0.5)] ${className}`}
      style={{ width: size, height: size, background: meta.color }}
    >
      {inner}
    </span>
  );
}

export function ClassPill({ cls }: { cls: Classification }) {
  const meta = CLASS_META[cls];
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-bold" style={{ background: `${meta.color}26`, color: meta.color }}>
      <ClassIcon cls={cls} size={14} />
      {meta.label}
    </span>
  );
}
