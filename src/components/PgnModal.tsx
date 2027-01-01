import { FileText, Upload } from 'lucide-react';
import { useState } from 'react';
import { metaFromPgn } from '../lib/pgn.ts';
import { navigate, useApp } from '../state/AppContext.tsx';
import { Modal } from './ui.tsx';

export function PgnModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { rememberGame } = useApp();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      const { meta } = metaFromPgn(text, 'pgn');
      await rememberGame({ meta, pgn: text });
      onClose();
      setText('');
      navigate({ name: 'review', id: meta.id });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setText(await f.text());
  };

  return (
    <Modal open={open} onClose={onClose} title="Analyze a PGN">
      <p className="mb-3 text-sm text-slate-400">Paste any PGN (Chess.com, Lichess, OTB…). Clock comments like [%clk] are used for time insights.</p>
      <textarea
        name="pgn"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'[Event "Casual Game"]\n[White "You"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ...'}
        className="scrollbar-thin h-56 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 p-3 font-mono text-sm text-slate-200 outline-none focus:border-accent"
        spellCheck={false}
        autoFocus
      />
      {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="btn btn-ghost cursor-pointer">
          <Upload size={16} /> Load .pgn file
          <input type="file" accept=".pgn,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </label>
        <button className="btn btn-primary" onClick={submit} disabled={!text.trim()}>
          <FileText size={16} /> Review game
        </button>
      </div>
    </Modal>
  );
}
