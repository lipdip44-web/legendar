import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { CaptionPage, CaptionStyle, Project, Word } from '../lib/types';
import type { LayoutResult } from '../lib/captions/layout';
import { findPage, mergeNext, pageKey, removePage, splitPage } from '../lib/captions/edit';
import { useBack, useDragToClose } from '../lib/device';
import { useApp } from '../lib/store/app';
import { VideoPreview, type PlayerHandle } from '../components/VideoPreview';
import { TranscriptEditor } from '../components/TranscriptEditor';
import { CaptionEditor } from '../components/CaptionEditor';
import { StylePreview } from '../components/StylePreview';
import { TouchTimeline } from '../components/TouchTimeline';
import type { ControlsTab } from '../components/StyleControls';
import { IconBack, IconCenter, IconCheck, IconChevron, IconFont, IconMerge, IconMotion, IconPalette, IconPencil, IconRedo, IconSerif, IconSplit, IconStar, IconText, IconTrash, IconUndo, IconWand } from '../components/icons';

interface Props {
  project: Project;
  file: Blob;
  src: string;
  player: RefObject<PlayerHandle | null>;
  layout: LayoutResult;
  style: CaptionStyle;
  styles: CaptionStyle[];
  time: number;
  playing: boolean;
  hasOverrides: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onTime: (t: number) => void;
  onPlaying: (p: boolean) => void;
  getTime: () => number;
  onStyle: (p: Partial<CaptionStyle>) => void;
  onWords: (words: Word[], coalesce?: boolean) => void;
  onPreset: (id: string) => void;
  onReset: () => void;
  onToggleEmphasis: ((id: string) => void) | null;
  onName: (name: string) => void;
  onNameDone: () => void;
  onExport: () => void;
  onSaveStyle: () => void;
  onCopyStyle: () => void;
  onLeave: () => void;
  controls: (only: ControlsTab) => ReactNode;
}

type Tool = 'styles' | 'transcript' | 'caption' | ControlsTab;

const TOOLS: { id: Tool; label: string; icon: ReactNode }[] = [
  { id: 'styles', label: 'Estilos', icon: <IconPalette size={22} /> },
  { id: 'transcript', label: 'Legendas', icon: <IconText size={22} /> },
  { id: 'text', label: 'Letra e cor', icon: <IconFont size={22} /> },
  { id: 'emphasis', label: 'Destaques', icon: <IconSerif size={22} /> },
  { id: 'animation', label: 'Animação', icon: <IconMotion size={22} /> },
  { id: 'layout', label: 'Posição', icon: <IconCenter size={22} /> },
];

/** Editor no telemóvel: vídeo, linha do tempo e ferramentas num só ecrã; as opções abrem por baixo do vídeo. */
export function EditorMobile(p: Props) {
  const { project, layout, style, player, onWords } = p;
  const { notify } = useApp();
  const [tool, setTool] = useState<Tool | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const pages = layout.pages;
  const index = findPage(pages, sel);
  const sheet = useRef<HTMLElement>(null);

  const closeTool = useCallback(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    setTool(null);
  }, []);
  useBack(() => setSel(null), !!sel && !tool);
  useBack(closeTool, !!tool);
  const drag = useDragToClose(sheet, closeTool);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = tabs.current;
    const el = box?.querySelector<HTMLElement>('[aria-selected=true]');
    if (box && el) box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' });
  }, [tool]);

  useEffect(() => {
    // Uma vez só: os três gestos que não se adivinham.
    try {
      if (localStorage.getItem('legendar.gestos')) return;
      localStorage.setItem('legendar.gestos', '1');
    } catch {
      return;
    }
    notify('Toca na legenda para corrigir, arrasta para mover, belisca para mudar o tamanho.');
  }, [notify]);

  /** Mostra o bloco já com todas as palavras no ecrã. */
  const show = useCallback(
    (page: CaptionPage) => {
      const last = page.lines[page.lines.length - 1].slice(-1)[0].word;
      player.current?.pause();
      player.current?.seek(Math.max(page.start + 0.01, Math.min(page.end - 0.04, last.start + 0.35)));
    },
    [player],
  );
  const edit = useCallback(
    (page: CaptionPage) => {
      setSel(pageKey(page));
      setTool('caption');
      show(page);
    },
    [show],
  );
  const step = (d: number) => {
    const page = pages[index + d];
    if (!page) return;
    setSel(pageKey(page));
    show(page);
  };

  const select = useCallback(
    (i: number) => {
      const page = pages[i];
      setSel(page ? pageKey(page) : null);
      if (!page) return;
      player.current?.pause();
      const t = p.getTime();
      if (t < page.start || t >= page.end) player.current?.seek(page.start + 0.01);
    },
    [pages, player, p.getTime], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const split = () => {
    const r = splitPage(project.words, pages, index, p.getTime());
    if (!r) return notify('Esta legenda só tem uma palavra.');
    onWords(r.words);
    setSel(r.at.id);
    player.current?.seek(r.at.start + 0.01);
  };
  const merge = () => {
    const w = mergeNext(project.words, pages, index);
    if (w) onWords(w);
    else notify('Não há mais legendas a seguir.');
  };
  const remove = () => {
    onWords(removePage(project.words, pages, index));
    setSel(null);
    setTool(null);
    notify('Legenda apagada. Para a recuperar, toca em desfazer.');
  };

  const undo = (
    <>
      <button className="btn icon-btn btn-ghost" aria-label="Desfazer" disabled={!p.canUndo} onClick={p.onUndo}>
        <IconUndo size={20} />
      </button>
      <button className="btn icon-btn btn-ghost" aria-label="Refazer" disabled={!p.canRedo} onClick={p.onRedo}>
        <IconRedo size={20} />
      </button>
    </>
  );

  return (
    <div className="med">
      <header className="topbar">
        <div className="left">
          <button className="btn icon-btn btn-ghost" onClick={p.onLeave} aria-label="Início">
            <IconBack size={20} />
          </button>
        </div>
        <input className="title-input" value={project.name} aria-label="Nome do projeto" enterKeyHint="done" onChange={(e) => p.onName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} onBlur={p.onNameDone} />
        <div className="right">
          <button className="btn btn-primary" onClick={p.onExport}>
            Exportar
          </button>
        </div>
      </header>

      <VideoPreview
        ref={player}
        src={p.src}
        meta={project.meta}
        layout={layout}
        style={style}
        startAt={p.time}
        onTime={p.onTime}
        onPlaying={p.onPlaying}
        onMove={p.onStyle}
        onScale={(fontSize) => p.onStyle({ fontSize })}
        onOpenCaption={edit}
        openOn="tap"
        outlined={index >= 0 && !p.playing}
        aids={tool === 'layout'}
        extra={undo}
      />

      <TouchTimeline
        file={p.file}
        duration={project.meta.duration}
        aspect={project.meta.width / project.meta.height}
        layout={layout}
        time={p.time}
        playing={p.playing}
        selected={index}
        hidden={!!tool}
        getTime={p.getTime}
        onGrab={() => player.current?.pause()}
        onScrub={(t) => player.current?.scrub(t)}
        onSelect={select}
      />

      {tool ? (
        <section className={`med-sheet t-${tool}`} ref={sheet} key={tool === 'caption' ? 'caption' : 'tool'}>
          <div className="med-head">
            <div className="grab" {...drag} aria-hidden="true" />
            {tool === 'caption' ? (
              <div className="cap-nav">
                <button className="btn icon-btn btn-ghost" aria-label="Legenda anterior" disabled={index <= 0} onPointerDown={(e) => e.preventDefault()} onClick={() => step(-1)}>
                  <IconChevron dir="left" size={20} />
                </button>
                <b>
                  Legenda {index + 1} de {pages.length}
                </b>
                <button className="btn icon-btn btn-ghost" aria-label="Legenda seguinte" disabled={index < 0 || index >= pages.length - 1} onPointerDown={(e) => e.preventDefault()} onClick={() => step(1)}>
                  <IconChevron size={20} />
                </button>
              </div>
            ) : (
              <div className="med-tabs" role="tablist" ref={tabs}>
                {TOOLS.map((t) => (
                  <button
                    key={t.id}
                    role="tab"
                    aria-selected={tool === t.id}
                    onClick={() => setTool(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}
            <button className="btn icon-btn btn-ghost done" aria-label="Concluído" onPointerDown={(e) => e.preventDefault()} onClick={closeTool}>
              <IconCheck size={22} />
            </button>
          </div>
          <div className="med-body" key={tool}>
            {tool === 'styles' && (
              <div className="style-strip">
                {p.styles.map((s) => {
                  const on = s.id === project.styleId;
                  return (
                    <button
                      key={s.id}
                      className={`style-card${on ? ' selected' : ''}`}
                      aria-pressed={on}
                      ref={on ? centre : undefined}
                      onClick={() => p.onPreset(s.id)}
                    >
                      <span className="thumb">
                        <StylePreview style={s} background={s.thumbnail} />
                      </span>
                      <span className="name">{s.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {tool === 'transcript' && (
              <TranscriptEditor
                words={project.words}
                layout={layout}
                time={p.time}
                onChange={(w) => onWords(w, true)}
                onSeek={(t) => player.current?.seek(t)}
                onToggleEmphasis={p.onToggleEmphasis}
                onEdit={(id) => {
                  const page = pages[findPage(pages, id)];
                  if (page) edit(page);
                }}
              />
            )}
            {tool === 'caption' && sel && (
              <CaptionEditor words={project.words} layout={layout} maxWords={style.maxWords} selected={sel} onSelected={setSel} onChange={(w) => onWords(w, true)} onToggleEmphasis={p.onToggleEmphasis} />
            )}
            {(tool === 'text' || tool === 'emphasis' || tool === 'animation' || tool === 'layout') && (
              <>
                {p.controls(tool)}
                {p.hasOverrides && (
                  <button className="btn btn-block btn-ghost" onClick={p.onReset}>
                    Repor o estilo original
                  </button>
                )}
              </>
            )}
          </div>
        </section>
      ) : index >= 0 ? (
        <nav className="med-bar sel" aria-label="Legenda selecionada">
          <button className="back" aria-label="Fechar seleção" onClick={() => setSel(null)}>
            <IconChevron dir="left" size={22} />
          </button>
          <ToolBtn icon={<IconPencil size={22} />} label="Editar" onClick={() => edit(pages[index])} />
          <ToolBtn icon={<IconSplit size={22} />} label="Dividir" onClick={split} />
          <ToolBtn icon={<IconMerge size={22} />} label="Juntar" onClick={merge} disabled={index >= pages.length - 1} />
          <ToolBtn icon={<IconTrash size={22} />} label="Apagar" onClick={remove} />
        </nav>
      ) : (
        <nav className="med-bar" aria-label="Ferramentas">
          {TOOLS.map((t) => (
            <ToolBtn key={t.id} icon={t.icon} label={t.label} onClick={() => setTool(t.id)} />
          ))}
          <ToolBtn icon={<IconWand size={22} />} label="Copiar estilo" onClick={p.onCopyStyle} />
          <ToolBtn icon={<IconStar size={22} />} label="Guardar estilo" onClick={p.onSaveStyle} />
        </nav>
      )}
    </div>
  );
}

/** Ao abrir os estilos, o que está em uso aparece logo à vista. */
const centre = (el: HTMLElement | null) => {
  const box = el?.parentElement;
  if (el && box && !box.dataset.ok) {
    box.dataset.ok = '1';
    box.scrollLeft = el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2;
  }
};

function ToolBtn({ icon, label, onClick, disabled }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button className="mtool" onClick={onClick} disabled={disabled}>
      {icon}
      <span>{label}</span>
    </button>
  );
}
