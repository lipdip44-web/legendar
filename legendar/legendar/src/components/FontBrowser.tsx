import { useEffect, useMemo, useRef, useState } from 'react';
import { allFonts, loadAllCatalogs, onFontsRegistered, type FontCategory, type FontDef } from '../lib/captions/fontCatalog';
import { loadCustomFonts } from '../lib/captions/customFonts';
import { ensureFont } from '../lib/captions/fonts';
import { Modal } from './ui';

const CATS: { value: FontCategory | 'all' | 'mine'; label: string }[] = [
  { value: 'all', label: 'Todas' },
  { value: 'sans', label: 'Sem serifa' },
  { value: 'serif', label: 'Serifa' },
  { value: 'display', label: 'Destaque' },
  { value: 'handwritten', label: 'Manuscrita' },
  { value: 'mono', label: 'Máquina / mono' },
  { value: 'mine', label: 'Criadas por mim' },
];

const PAGE = 60;

/** Escolher entre todas as fontes: as do site, mais de 2200 (Google Fonts, Fontsource, Fontshare e do aparelho) e as criadas a partir de vídeos. */
export function FontBrowser({ current, onPick, onClose, sample = 'Legendas que prendem' }: { current: string; onPick: (f: FontDef) => void; onClose: () => void; sample?: string }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<FontCategory | 'all' | 'mine'>('all');
  const [tick, setTick] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [state, setState] = useState<'loading' | 'ready' | 'offline'>('loading');

  useEffect(() => {
    const off = onFontsRegistered(() => setTick((n) => n + 1));
    Promise.all([loadAllCatalogs(), loadCustomFonts()])
      .then(() => setState('ready'))
      .catch(() => setState('offline'));
    return () => {
      off();
    };
  }, []);

  const list = useMemo(() => {
    void tick;
    const term = q.trim().toLowerCase();
    const rank = (d: FontDef) => (d.src === 'custom' ? 0 : d.src === 'local' ? 1 : d.src === 'google' ? 3 : 2);
    return allFonts()
      .filter((d) => (cat === 'all' ? true : cat === 'mine' ? d.src === 'custom' : d.category === cat || (cat === 'sans' && d.category === 'condensed') || (cat === 'display' && d.category === 'rounded')))
      .filter((d) => !term || d.family.toLowerCase().includes(term))
      .sort((a, b) => {
        if (term) {
          const sa = a.family.toLowerCase().startsWith(term) ? 0 : 1;
          const sb = b.family.toLowerCase().startsWith(term) ? 0 : 1;
          if (sa !== sb) return sa - sb;
        }
        return rank(a) - rank(b) || a.family.localeCompare(b.family);
      });
  }, [q, cat, tick]);

  useEffect(() => setLimit(PAGE), [q, cat]);

  return (
    <Modal title="Escolher fonte" onClose={onClose} width={620}>
      <div className="fb-top">
        <input className="input" autoFocus placeholder={`Procurar em ${allFonts().length} fontes…`} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Procurar fonte" />
        <div className="fb-cats" role="tablist">
          {CATS.map((c) => (
            <button key={c.value} role="tab" aria-selected={cat === c.value} className={cat === c.value ? 'on' : ''} onClick={() => setCat(c.value)}>
              {c.label}
            </button>
          ))}
        </div>
        {state === 'offline' && <div className="hint">Sem ligação ao Google Fonts: mostro só as fontes do site.</div>}
      </div>
      <div
        className="fb-list"
        onScroll={(e) => {
          const el = e.currentTarget;
          if (el.scrollTop + el.clientHeight > el.scrollHeight - 300 && limit < list.length) setLimit((n) => n + PAGE);
        }}
      >
        {list.slice(0, limit).map((d) => (
          <FontRow key={d.family} def={d} sample={sample} selected={d.family === current} onPick={() => onPick(d)} />
        ))}
        {!list.length && <div className="fb-empty">Nenhuma fonte com esse nome.</div>}
      </div>
    </Modal>
  );
}

function FontRow({ def, sample, selected, onPick }: { def: FontDef; sample: string; selected: boolean; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [ready, setReady] = useState(def.src === 'local');
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Só descarrega a fonte quando a linha aparece no ecrã.
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        io.disconnect();
        const w = def.weights.includes(400) ? 400 : def.weights[Math.floor(def.weights.length / 2)] ?? 400;
        ensureFont(def.family, w, false).then(() => setReady(true));
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [def]);
  const tag = def.src === 'custom' ? 'Criada' : def.src === 'local' ? 'Rápida' : def.src === 'system' ? 'Do aparelho' : def.src === 'fontshare' ? 'Fontshare' : def.src === 'fontsource' ? 'Livre' : null;
  return (
    <button ref={ref} className={`fb-row${selected ? ' on' : ''}`} onClick={onPick}>
      <span className="fb-sample" style={{ fontFamily: ready ? `"${def.family}", system-ui` : 'system-ui', opacity: ready ? 1 : 0.35 }}>
        {sample}
      </span>
      <span className="fb-name">
        {def.family}
        {tag && <span className="tag">{tag}</span>}
      </span>
    </button>
  );
}
