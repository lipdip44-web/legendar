import { useEffect, useMemo, useRef, useState } from 'react';
import type { Word } from '../lib/types';
import type { LayoutResult } from '../lib/captions/layout';
import { wordId } from '../lib/captions/text';
import { formatTime } from './ui';
import { IconPencil, IconPlus, IconSerif, IconSplit, IconTrash } from './icons';

interface Props {
  words: Word[];
  layout: LayoutResult;
  time: number;
  onChange: (words: Word[]) => void;
  onSeek: (t: number) => void;
  /** Marca/desmarca a palavra como palavra-chave (null se o estilo não usa). */
  onToggleEmphasis?: ((id: string) => void) | null;
  /** Telemóvel: tocar numa legenda abre-a para corrigir (em vez de palavra a palavra). */
  onEdit?: (id: string) => void;
  /** Palavra a selecionar (duplo clique na legenda ou na linha do tempo). */
  focus?: { id: string } | null;
}

export function TranscriptEditor({ words, layout, time, onChange, onSeek, onToggleEmphasis, onEdit, focus }: Props) {
  const [selId, setSelId] = useState<string | null>(focus?.id ?? null);
  useEffect(() => {
    if (focus) setSelId(focus.id);
  }, [focus]);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const activeRef = useRef<HTMLDivElement>(null);
  const sel = words.find((w) => w.id === selId) ?? null;
  const emphIds = useMemo(() => new Set(layout.pages.flatMap((p) => p.lines.flat().filter((pw) => pw.emphasis).map((pw) => pw.word.id))), [layout]);

  // Palavras que não aparecem em nenhum bloco (ex.: vazias) não são mostradas.
  const pages = layout.pages;
  const activePage = useMemo(() => pages.findIndex((p) => time >= p.start && time < p.end), [pages, time]);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activePage]);

  const update = (id: string, patch: Partial<Word>) => onChange(words.map((w) => (w.id === id ? { ...w, ...patch } : w)));

  const remove = (id: string) => {
    const i = words.findIndex((w) => w.id === id);
    const next = words.filter((w) => w.id !== id);
    onChange(next);
    setSelId(next[Math.min(i, next.length - 1)]?.id ?? null);
  };

  const insertAfter = (id: string) => {
    const i = words.findIndex((w) => w.id === id);
    const w = words[i];
    const next = words[i + 1];
    const start = w.end;
    const end = next ? Math.max(start + 0.05, Math.min(next.start, start + 0.4)) : start + 0.4;
    const nw: Word = { id: wordId(), text: '…', start, end };
    const copy = words.slice();
    copy.splice(i + 1, 0, nw);
    onChange(copy);
    setSelId(nw.id);
  };

  const doReplace = () => {
    if (!find.trim()) return;
    const f = find.trim().toLowerCase();
    let n = 0;
    const next = words.map((w) => {
      const core = w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (core.toLowerCase() === f) {
        n++;
        return { ...w, text: w.text.replace(core, replace) };
      }
      return w;
    });
    if (n) onChange(next.filter((w) => w.text.trim()));
    setFind('');
    setReplace('');
  };

  return (
    <div>
      <div className="search-replace">
        <input className="input" placeholder="Procurar" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Procurar palavra" />
        <input className="input" placeholder="Substituir por" value={replace} onChange={(e) => setReplace(e.target.value)} aria-label="Substituir por" onKeyDown={(e) => e.key === 'Enter' && doReplace()} />
        <button className="btn" onClick={doReplace} disabled={!find.trim()}>
          Trocar
        </button>
      </div>

      <div className="transcript">
        {pages.map((p, pi) => (
          <div
            key={pi}
            ref={pi === activePage ? activeRef : undefined}
            className={`tpage${pi === activePage ? ' on' : ''}`}
            onClick={(e) => {
              if (onEdit) onEdit(p.lines[0][0].word.id);
              else if (e.target === e.currentTarget) onSeek(p.start + 0.01);
            }}
          >
            <span className="ts">{formatTime(p.start)}</span>
            <div className="words">
              {p.lines.flat().map((pw) => {
                const w = pw.word;
                const active = time >= w.start && time < w.end;
                return (
                  <button
                    key={w.id}
                    className={`tword${active ? ' active' : ''}${w.id === selId ? ' sel' : ''}${pw.emphasis ? ' emph' : ''}`}
                    onClick={() => {
                      if (onEdit) return; // a legenda inteira é que abre
                      setSelId(w.id);
                      onSeek(w.start + 0.01);
                    }}
                  >
                    {w.text}
                  </button>
                );
              })}
            </div>
            {onEdit && <IconPencil size={16} className="tedit" />}
          </div>
        ))}
        {!pages.length && <div className="empty">Sem texto.</div>}
      </div>

      {sel && (
        <div className="word-editor">
          <div className="row">
            <input
              className="input"
              value={sel.text}
              aria-label="Texto da palavra"
              autoFocus
              onChange={(e) => update(sel.id, { text: e.target.value })}
              onBlur={() => !sel.text.trim() && remove(sel.id)}
            />
            {onToggleEmphasis && (
              <button
                className={`btn icon-btn${emphIds.has(sel.id) ? ' on' : ''}`}
                title="Palavra-chave (fonte de destaque)"
                aria-label="Palavra-chave"
                aria-pressed={emphIds.has(sel.id)}
                onClick={() => onToggleEmphasis(sel.id)}
              >
                <IconSerif size={16} />
              </button>
            )}
            <button className="btn icon-btn" title="Inserir palavra a seguir" aria-label="Inserir palavra a seguir" onClick={() => insertAfter(sel.id)}>
              <IconPlus size={16} />
            </button>
            <button
              title="Começar novo bloco nesta palavra"
              aria-label="Começar novo bloco nesta palavra"
              aria-pressed={!!sel.breakBefore}
              className={`btn icon-btn${sel.breakBefore ? ' on' : ''}`}
              onClick={() => update(sel.id, { breakBefore: !sel.breakBefore })}
            >
              <IconSplit size={16} />
            </button>
            <button className="btn icon-btn btn-danger" title="Apagar palavra" aria-label="Apagar palavra" onClick={() => remove(sel.id)}>
              <IconTrash size={16} />
            </button>
          </div>
          <div className="times">
            <TimeNudge label="Início" value={sel.start} onChange={(v) => update(sel.id, { start: Math.min(v, sel.end - 0.02) })} />
            <TimeNudge label="Fim" value={sel.end} onChange={(v) => update(sel.id, { end: Math.max(v, sel.start + 0.02) })} />
          </div>
        </div>
      )}
    </div>
  );
}

export function TimeNudge({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="subtle" style={{ fontSize: 12, marginBottom: 4 }}>
        {label}
      </div>
      <div className="nudge">
        <button className="btn btn-sm icon-btn" aria-label={`${label} −0,05 s`} onClick={() => onChange(Math.max(0, value - 0.05))}>
          −
        </button>
        <input className="input" value={formatTime(value, true)} readOnly aria-label={label} style={{ height: 32 }} />
        <button className="btn btn-sm icon-btn" aria-label={`${label} +0,05 s`} onClick={() => onChange(value + 0.05)}>
          +
        </button>
      </div>
    </div>
  );
}
