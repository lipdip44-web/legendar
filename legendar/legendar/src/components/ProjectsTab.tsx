import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../lib/types';
import { useApp } from '../lib/store/app';
import { projectsDb } from '../lib/store/db';
import { daysLeft, downloadOriginals, groupByDay, KEEP_DAYS } from '../lib/projects';
import { IconCheck, IconDownload, IconTrash, IconX } from './icons';
import { formatTime, Modal } from './ui';

type Rect = { x: number; y: number; w: number; h: number };
const videos = (n: number) => `${n} vídeo${n === 1 ? '' : 's'}`;

/** Elemento que faz scroll: a área principal no computador, a página no telemóvel. */
function scroller(el: HTMLElement): HTMLElement {
  const main = el.closest<HTMLElement>('.home-main');
  return main && main.scrollHeight > main.clientHeight + 1 && getComputedStyle(main).overflowY !== 'visible' ? main : (document.scrollingElement as HTMLElement);
}

export function ProjectsTab({ projects }: { projects: Project[] }) {
  const { go, refresh, notify } = useApp();
  const root = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [mode, setMode] = useState(false);
  const [box, setBox] = useState<Rect | null>(null);
  const [toDelete, setToDelete] = useState<Project[] | null>(null);
  const [busy, setBusy] = useState<'delete' | 'download' | null>(null);
  const groups = useMemo(() => groupByDay(projects), [projects]);
  const ordered = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const picked = useMemo(() => ordered.filter((p) => selected.has(p.id)), [ordered, selected]);
  const selecting = mode || picked.length > 0;

  const selRef = useRef(selected);
  selRef.current = selected;
  const anchor = useRef<string | null>(null);
  /** O clique que o navegador dispara no fim de um arrasto não deve abrir o projeto. */
  const skipClick = useRef(false);

  const clear = useCallback(() => {
    setSelected(new Set());
    setMode(false);
    anchor.current = null;
  }, []);

  const toggle = (id: string) => {
    const next = new Set(selRef.current);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
    if (!next.size) setMode(false);
    anchor.current = id;
  };

  const toggleMany = (items: Project[]) => {
    const next = new Set(selRef.current);
    const all = items.every((p) => next.has(p.id));
    for (const p of items) all ? next.delete(p.id) : next.add(p.id);
    setSelected(next);
    if (!next.size) setMode(false);
  };

  const onCard = (e: React.MouseEvent, p: Project) => {
    if (e.shiftKey && anchor.current) {
      const a = ordered.findIndex((x) => x.id === anchor.current);
      const b = ordered.findIndex((x) => x.id === p.id);
      if (a >= 0) {
        setSelected(new Set([...selRef.current, ...ordered.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)]));
        return;
      }
    }
    if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) toggle(p.id);
    else go({ name: 'editor', projectId: p.id });
  };

  // ---- Arrastar com o rato: retângulo de seleção, com scroll automático nas bordas ----
  const onPointerDown = (e: React.PointerEvent) => {
    skipClick.current = false;
    const el = root.current;
    if (!el || e.pointerType === 'touch' || e.button !== 0 || (e.target as HTMLElement).closest('[data-nodrag]')) return;
    const sc = scroller(el);
    const origin = el.getBoundingClientRect();
    const start = { x: e.clientX - origin.left, y: e.clientY - origin.top };
    const last = { x: e.clientX, y: e.clientY };
    const from = { x: e.clientX, y: e.clientY };
    const base = new Set(selRef.current);
    const cards = [...el.querySelectorAll<HTMLElement>('[data-pid]')].map((c) => {
      const r = c.getBoundingClientRect();
      return { id: c.dataset.pid!, x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height };
    });
    let active = false;
    let raf = 0;

    const paint = () => {
      const o = el.getBoundingClientRect();
      const cx = Math.max(0, Math.min(o.width, last.x - o.left));
      const cy = Math.max(0, Math.min(o.height, last.y - o.top));
      const r = { x: Math.min(start.x, cx), y: Math.min(start.y, cy), w: Math.abs(cx - start.x), h: Math.abs(cy - start.y) };
      setBox(r);
      const next = new Set(base);
      for (const c of cards) if (c.x < r.x + r.w && c.x + c.w > r.x && c.y < r.y + r.h && c.y + c.h > r.y) next.add(c.id);
      const cur = selRef.current;
      if (next.size !== cur.size || [...next].some((id) => !cur.has(id))) {
        selRef.current = next;
        setSelected(next);
      }
    };
    const loop = () => {
      const main = sc !== document.scrollingElement ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const edge = 56;
      const over = last.y < main.top + edge ? last.y - main.top - edge : last.y > main.bottom - edge ? last.y - main.bottom + edge : 0;
      if (over) {
        const before = sc.scrollTop;
        sc.scrollTop += Math.max(-22, Math.min(22, over / 3));
        if (sc.scrollTop !== before) paint();
      }
      raf = requestAnimationFrame(loop);
    };
    const move = (ev: PointerEvent) => {
      last.x = ev.clientX;
      last.y = ev.clientY;
      if (!active) {
        if (Math.hypot(last.x - from.x, last.y - from.y) < 6) return;
        active = true;
        raf = requestAnimationFrame(loop);
      }
      paint();
    };
    const end = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      stopDrag.current = null;
      if (active) {
        skipClick.current = true;
        window.setTimeout(() => (skipClick.current = false), 60);
        setBox(null);
      }
    };
    stopDrag.current = end;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);

  // ---- Telemóvel: premir longamente seleciona; continuar a deslizar o dedo seleciona os seguintes ----
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let timer = 0;
    let painting = false;
    let from = { x: 0, y: 0 };
    const cardAt = (x: number, y: number) => document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-pid]')?.dataset.pid;
    const add = (id?: string) => {
      if (!id || selRef.current.has(id)) return;
      const next = new Set(selRef.current).add(id);
      selRef.current = next;
      setSelected(next);
      anchor.current = id;
    };
    const start = (e: TouchEvent) => {
      window.clearTimeout(timer);
      painting = false;
      if (e.touches.length !== 1 || (e.target as HTMLElement).closest('[data-nodrag]')) return;
      from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = window.setTimeout(() => {
        const id = cardAt(from.x, from.y);
        if (!id) return;
        painting = true;
        skipClick.current = true;
        navigator.vibrate?.(12);
        add(id);
      }, 420);
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (painting) {
        e.preventDefault();
        add(cardAt(t.clientX, t.clientY));
      } else if (Math.hypot(t.clientX - from.x, t.clientY - from.y) > 10) window.clearTimeout(timer);
    };
    const end = (e: TouchEvent) => {
      window.clearTimeout(timer);
      if (painting) e.preventDefault(); // sem o clique que abriria o projeto
      painting = false;
    };
    const menu = (e: Event) => {
      if (painting) e.preventDefault();
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    el.addEventListener('contextmenu', menu);
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
      el.removeEventListener('contextmenu', menu);
    };
  }, []);

  // ---- Teclado: Ctrl+A, Delete, Esc ----
  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    keys.current = (e) => {
      if (busy || document.querySelector('.overlay') || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelected(new Set(ordered.map((p) => p.id)));
      } else if (e.key === 'Escape' && selecting) clear();
      else if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) {
        e.preventDefault();
        setToDelete(picked);
      }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const download = async (items: Project[]) => {
    if (busy) return;
    setBusy('download');
    if (items.length > 1) notify(`A baixar ${videos(items.length)}. Se o navegador perguntar, permite várias transferências.`);
    try {
      const ok = await downloadOriginals(items);
      if (ok < items.length) notify(items.length === 1 ? 'O vídeo original já não está guardado neste navegador.' : `${items.length - ok} de ${items.length} já não estavam guardados.`, 'error');
      else if (items.length === 1) notify('Vídeo original a ser baixado, sem legendas.', 'success');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!toDelete || busy) return;
    setBusy('delete');
    try {
      await projectsDb.removeMany(toDelete.map((p) => p.id));
      await refresh();
      const gone = new Set(toDelete.map((p) => p.id));
      const left = new Set([...selRef.current].filter((id) => !gone.has(id)));
      setSelected(left);
      if (!left.size) setMode(false);
      notify(`${videos(toDelete.length)} apagado${toDelete.length === 1 ? '' : 's'}.`, 'success');
      setToDelete(null);
    } catch {
      notify('Não foi possível apagar. Tenta outra vez.', 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!projects.length) return <div className="empty">Ainda não há projetos. Os vídeos que legendares ficam guardados aqui.</div>;

  return (
    <div
      ref={root}
      className={`projects-area${selecting ? ' selecting' : ''}${box ? ' dragging' : ''}`}
      onPointerDown={onPointerDown}
      onDragStart={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        if (!skipClick.current) return;
        skipClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="projects-info">
        <span>
          Os vídeos são apagados sozinhos {KEEP_DAYS} dias depois da última edição.
          <span className="tip-mouse"> Arrasta o rato por cima dos vídeos para selecionar vários.</span>
          <span className="tip-touch"> Mantém o dedo num vídeo para selecionar vários.</span>
        </span>
        <button className="btn btn-sm" data-nodrag onClick={() => (selecting ? clear() : setMode(true))}>
          {selecting ? 'Cancelar' : 'Selecionar'}
        </button>
      </div>

      {groups.map((g) => {
        const all = g.items.every((p) => selected.has(p.id));
        return (
          <section key={g.key} className="day" aria-label={`${g.label}, ${g.date}`}>
            <header className="day-head">
              <h2>{g.label}</h2>
              <span className="day-date">{g.date}</span>
              <span className="day-count">{videos(g.items.length)}</span>
              <button className="day-all" data-nodrag onClick={() => toggleMany(g.items)} aria-label={`${all ? 'Desmarcar' : 'Selecionar'} os vídeos de ${g.date}`}>
                {all ? 'Desmarcar dia' : 'Selecionar dia'}
              </button>
            </header>
            <div className="projects">
              {g.items.map((p) => {
                const on = selected.has(p.id);
                const left = daysLeft(p);
                return (
                  <div key={p.id} data-pid={p.id} className={`project${on ? ' picked' : ''}`}>
                    <button className="pthumb" onClick={(e) => onCard(e, p)} aria-label={selecting ? `Selecionar ${p.name}` : `Abrir ${p.name}`} aria-pressed={selecting ? on : undefined}>
                      {p.thumbnail ? <img src={p.thumbnail} alt="" loading="lazy" draggable={false} /> : null}
                      {left <= 7 && <span className="expires">{left === 1 ? 'Último dia' : `Faltam ${left} dias`}</span>}
                      <span className="dur">{formatTime(p.meta.duration)}</span>
                    </button>
                    <button className="pcheck" role="checkbox" aria-checked={on} aria-label={`Selecionar ${p.name}`} data-nodrag onClick={() => toggle(p.id)}>
                      {on && <IconCheck size={13} strokeWidth={3.2} />}
                    </button>
                    <span className="menu" data-nodrag>
                      <button className="btn btn-sm icon-btn" aria-label={`Baixar o original de ${p.name}`} title="Baixar vídeo original (sem legendas)" onClick={() => void download([p])}>
                        <IconDownload size={13} />
                      </button>
                      <button className="btn btn-sm icon-btn" aria-label={`Apagar ${p.name}`} title="Apagar" onClick={() => setToDelete([p])}>
                        <IconTrash size={13} />
                      </button>
                    </span>
                    <span className="pname" title={p.name}>
                      {p.name}
                    </span>
                    <span className="pdate">{new Date(p.createdAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}</span>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}

      {box && <div className="marquee" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}

      {selecting && (
        <div className="sel-bar" role="toolbar" aria-label="Vídeos selecionados" data-nodrag>
          <b aria-live="polite">{picked.length === 0 ? 'Escolhe os vídeos' : <>{picked.length}<span className="hide-xs"> selecionado{picked.length === 1 ? '' : 's'}</span></>}</b>
          <button className="btn btn-sm btn-ghost" onClick={() => (picked.length === ordered.length ? clear() : setSelected(new Set(ordered.map((p) => p.id))))}>
            {picked.length === ordered.length ? 'Nenhum' : 'Todos'}
          </button>
          <button className="btn btn-sm" disabled={!picked.length || !!busy} onClick={() => void download(picked)} aria-label="Baixar originais">
            <IconDownload size={14} /> <span className="hide-xs">{busy === 'download' ? 'A baixar…' : 'Baixar originais'}</span>
          </button>
          <button className="btn btn-sm btn-del" disabled={!picked.length || !!busy} onClick={() => setToDelete(picked)}>
            <IconTrash size={14} /> Apagar
          </button>
          <button className="btn btn-sm icon-btn btn-ghost" aria-label="Cancelar seleção" onClick={clear}>
            <IconX size={15} />
          </button>
        </div>
      )}

      {toDelete && (
        <div data-nodrag>
          <Modal
            title={toDelete.length === 1 ? `Apagar "${toDelete[0].name}"?` : `Apagar ${toDelete.length} vídeos?`}
            description="Os projetos e os vídeos originais guardados neste navegador são removidos. Não dá para desfazer."
            onClose={() => setToDelete(null)}
            actions={
              <>
                <button className="btn" onClick={() => setToDelete(null)}>
                  Cancelar
                </button>
                <button className="btn btn-del" disabled={!!busy} onClick={() => void remove()}>
                  {busy === 'delete' ? 'A apagar…' : toDelete.length === 1 ? 'Apagar' : `Apagar ${toDelete.length}`}
                </button>
              </>
            }
          />
        </div>
      )}
    </div>
  );
}
