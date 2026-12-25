import { useEffect, useRef, useState } from 'react';
import type { Word } from '../lib/types';
import type { LayoutResult } from '../lib/captions/layout';
import { findPage, pageKey, pageText, pageWords, replaceWords, retime } from '../lib/captions/edit';
import { TimeNudge } from './TranscriptEditor';

interface Props {
  words: Word[];
  layout: LayoutResult;
  maxWords: number;
  /** Primeira palavra do bloco a editar. */
  selected: string;
  onSelected: (id: string) => void;
  onChange: (words: Word[]) => void;
  onToggleEmphasis: ((id: string) => void) | null;
}

/** Corrigir um bloco inteiro de uma vez, como numa mensagem (telemóvel). */
export function CaptionEditor({ words, layout, maxWords, selected, onSelected, onChange, onToggleEmphasis }: Props) {
  const index = findPage(layout.pages, selected);
  const page = layout.pages[index];
  // O que havia ao abrir este bloco: as correções calculam-se sempre a partir daqui (não acumulam erros de tempo).
  const base = useRef<{ orig: Word[]; now: Word[]; next: string | null } | null>(null);
  const own = useRef<string | null>(null);
  const nudged = useRef(false); // tempos acertados à mão: passam a ser o ponto de partida
  const [text, setText] = useState('');

  const pageIds = page ? pageWords(page).map((w) => w.id + w.text).join() : '';
  useEffect(() => {
    if (!page || own.current === pageIds) return;
    // Bloco novo (setas, dividir, desfazer…): recomeça.
    own.current = pageIds;
    const ws = pageWords(page);
    const next = layout.pages[index + 1];
    base.current = { orig: ws, now: ws, next: next ? pageKey(next) : null };
    setText(pageText(page));
  }, [pageIds]); // eslint-disable-line react-hooks/exhaustive-deps

  const type = (v: string) => {
    setText(v);
    const b = base.current;
    if (!b) return;
    if (nudged.current) b.orig = b.now = pageWords(page);
    nudged.current = false;
    const fresh = retime(b.orig, v, maxWords);
    if (!fresh.length) return; // vazio: espera pelo texto novo (para apagar há o botão)
    const emph = new Map(words.map((w) => [w.id, w.emphasis]));
    for (const w of fresh) if (emph.has(w.id)) w.emphasis = emph.get(w.id);
    const next = replaceWords(words, new Set(b.now.map((w) => w.id)), fresh, b.next, fresh.length !== b.orig.length);
    b.now = fresh;
    own.current = fresh.map((w) => w.id + w.text).join();
    onChange(next);
    if (fresh[0].id !== selected) onSelected(fresh[0].id);
  };

  if (!page) return <p className="subtle">Escolhe uma legenda na linha do tempo.</p>;
  const shown = pageWords(page);
  const flat = page.lines.flat();
  const first = shown[0];
  const last = shown[shown.length - 1];
  const prevEnd = index > 0 ? layout.pages[index - 1].lines.flat().slice(-1)[0].word.end : 0;
  const nextStart = layout.pages[index + 1]?.start ?? Infinity;
  const set = (id: string, p: Partial<Word>) => {
    nudged.current = true;
    onChange(words.map((w) => (w.id === id ? { ...w, ...p } : w)));
  };

  return (
    <div className="cap-edit">
      <textarea
        className="input"
        rows={2}
        value={text}
        autoFocus
        aria-label="Texto da legenda"
        enterKeyHint="done"
        onFocus={(e) => e.currentTarget.setSelectionRange(text.length, text.length)}
        onChange={(e) => type(e.target.value.replace(/\n/g, ' '))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
      {onToggleEmphasis && (
        <div className="cap-words">
          <span className="subtle">Toca para destacar:</span>
          {flat.map((pw) => (
            <button key={pw.word.id} className={`cap-word${pw.emphasis ? ' on' : ''}`} aria-pressed={pw.emphasis} onPointerDown={(e) => e.preventDefault()} onClick={() => onToggleEmphasis(pw.word.id)}>
              {pw.word.text}
            </button>
          ))}
        </div>
      )}
      <div className="times">
        <TimeNudge label="Aparece" value={first.start} onChange={(v) => set(first.id, { start: Math.min(Math.max(v, prevEnd), first.end - 0.05) })} />
        <TimeNudge label="Última palavra acaba" value={last.end} onChange={(v) => set(last.id, { end: Math.max(Math.min(v, nextStart), last.start + 0.05) })} />
      </div>
    </div>
  );
}
