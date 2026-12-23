import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CaptionStyle, Project, Word } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { projectsDb, uid } from '../lib/store/db';
import { layoutCaptions } from '../lib/captions/layout';
import { aiEmphasis } from '../lib/captions/emphasis';
import { VideoPreview, type PlayerHandle } from '../components/VideoPreview';
import { TranscriptEditor } from '../components/TranscriptEditor';
import { StyleControls } from '../components/StyleControls';
import { StylePreview } from '../components/StylePreview';
import { Timeline } from '../components/Timeline';
import { IconBack, IconDownload, IconPalette, IconRedo, IconSerif, IconSplit, IconStar, IconText, IconUndo, IconWand } from '../components/icons';
import { Modal } from '../components/ui';
import { ExportDialog } from './ExportDialog';

type Snapshot = Pick<Project, 'words' | 'styleId' | 'styleOverrides'>;

/** Histórico simples para desfazer/refazer; alterações seguidas (ex.: arrastar um slider) juntam-se. */
function useHistory() {
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const lastPush = useRef(0);
  const [, force] = useState(0);
  const api = useRef<ReturnType<typeof makeApi> | null>(null);
  function makeApi() {
    return {
    push(s: Snapshot, coalesce: boolean) {
      const now = performance.now();
      if (!(coalesce && now - lastPush.current < 600 && past.current.length)) {
        past.current.push(s);
        if (past.current.length > 100) past.current.shift();
      }
      lastPush.current = now;
      future.current = [];
      force((n) => n + 1);
    },
    undo(cur: Snapshot): Snapshot | null {
      const s = past.current.pop();
      if (!s) return null;
      future.current.push(cur);
      lastPush.current = 0;
      force((n) => n + 1);
      return s;
    },
    redo(cur: Snapshot): Snapshot | null {
      const s = future.current.pop();
      if (!s) return null;
      past.current.push(cur);
      lastPush.current = 0;
      force((n) => n + 1);
      return s;
    },
    canUndo: () => past.current.length > 0,
    canRedo: () => future.current.length > 0,
    };
  }
  if (!api.current) api.current = makeApi();
  return api.current;
}

export function Editor({ projectId }: { projectId: string }) {
  const { go, userStyles, notify, saveStyle, refresh } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [file, setFile] = useState<Blob | null>(null);
  const [leftTab, setLeftTab] = useState<'styles' | 'text'>('styles');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveAs, setSaveAs] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const player = useRef<PlayerHandle>(null);
  const history = useHistory();

  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    (async () => {
      const [p, f] = await Promise.all([projectsDb.get(projectId), projectsDb.getFile(projectId)]);
      if (!alive) return;
      if (!p || !f) {
        notify('Este projeto já não está disponível.', 'error');
        go({ name: 'home' });
        return;
      }
      url = URL.createObjectURL(f);
      setProject(p);
      setFile(f);
      setSrc(url);
    })();
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [projectId, go, notify]);

  const saveTimer = useRef<number>(0);
  const unsaved = useRef<Project | null>(null);
  const flush = useCallback(() => {
    window.clearTimeout(saveTimer.current);
    const p = unsaved.current;
    unsaved.current = null;
    if (p) void projectsDb.put({ ...p, updatedAt: Date.now() });
  }, []);
  const persist = useCallback(
    (p: Project) => {
      unsaved.current = p;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(flush, 400);
    },
    [flush],
  );
  // Ao sair do editor grava logo a última alteração (antes perdia-se se saísses em menos de 0,4 s).
  useEffect(() => flush, [flush]);

  // Estado atual num ref: as alterações calculam-se fora do setState (sem efeitos duplicados).
  const cur = useRef<Project | null>(null);
  cur.current = project;
  const commit = useCallback(
    (next: Project) => {
      cur.current = next;
      setProject(next);
      persist(next);
    },
    [persist],
  );
  const snap = (p: Project): Snapshot => ({ words: p.words, styleId: p.styleId, styleOverrides: p.styleOverrides });

  const update = useCallback(
    (patch: Partial<Project>, opts: { coalesce?: boolean; record?: boolean } = {}) => {
      const p = cur.current;
      if (!p) return;
      if (opts.record !== false) history.push(snap(p), !!opts.coalesce);
      commit({ ...p, ...patch });
    },
    [history, commit],
  );

  const baseStyle = useMemo(() => (project ? findStyle(userStyles, project.styleId) : null), [project, userStyles]);
  const style: CaptionStyle | null = useMemo(() => (baseStyle ? { ...baseStyle, ...(project?.styleOverrides ?? {}) } : null), [baseStyle, project?.styleOverrides]);
  const layout = useMemo(() => (project && style ? layoutCaptions(project.words, style, project.meta.width, project.meta.height) : null), [project, style]);

  const patchStyle = useCallback(
    (patch: Partial<CaptionStyle>, coalesce = true) => {
      const p = cur.current;
      if (!p) return;
      history.push(snap(p), coalesce);
      commit({ ...p, styleOverrides: { ...(p.styleOverrides ?? {}), ...patch } });
    },
    [history, commit],
  );

  const doUndo = useCallback(() => {
    const p = cur.current;
    if (!p) return;
    const s = history.undo(snap(p));
    if (s) commit({ ...p, ...s });
  }, [history, commit]);
  const doRedo = useCallback(() => {
    const p = cur.current;
    if (!p) return;
    const s = history.redo(snap(p));
    if (s) commit({ ...p, ...s });
  }, [history, commit]);

  /** Marca/desmarca uma palavra-chave (passa de automático para escolhas explícitas). */
  const toggleEmphasis = useCallback(
    (id: string) => {
      if (!project || !layout) return;
      const current = new Set(layout.pages.flatMap((p) => p.lines.flat().filter((pw) => pw.emphasis).map((pw) => pw.word.id)));
      if (current.has(id)) current.delete(id);
      else current.add(id);
      update({ words: project.words.map((w) => ({ ...w, emphasis: current.has(w.id) })) });
    },
    [project, layout, update],
  );

  const rerunEmphasis = useCallback(async () => {
    if (!project || !style) return;
    setAiBusy(true);
    const ids = await aiEmphasis(project.words, project.language, style.emphasisEvery);
    setAiBusy(false);
    if (ids) {
      update({ words: project.words.map((w) => ({ ...w, emphasis: ids.has(w.id) })) });
      notify('Palavras-chave escolhidas pela IA.', 'success');
    } else {
      // Sem IA: volta à escolha automática local (respeita a frequência escolhida).
      update({ words: project.words.map((w) => ({ ...w, emphasis: undefined })) });
      notify('Palavras-chave escolhidas automaticamente.', 'success');
    }
  }, [project, style, update, notify]);

  /** Começa um bloco novo na palavra que está a ser dita. */
  const splitHere = useCallback(() => {
    if (!project) return;
    const t = player.current?.currentTime() ?? time;
    const w = project.words.find((x) => x.start >= t - 0.05);
    if (!w) return;
    update({ words: project.words.map((x) => (x.id === w.id ? { ...x, breakBefore: true } : x)) });
  }, [project, time, update]);

  const onTime = useCallback((t: number) => setTime(t), []);
  const onMove = useCallback((pos: { positionX: number; positionY: number }) => patchStyle(pos, true), [patchStyle]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
      if (e.code === 'Space' && !typing && el.tagName !== 'BUTTON') {
        e.preventDefault();
        player.current?.toggle();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doUndo, doRedo]);

  if (!project || !src || !style || !layout || !file) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', height: '80vh' }}>
        <span className="spinner" style={{ width: 22, height: 22 }} />
      </div>
    );
  }

  const hasOverrides = !!project.styleOverrides && Object.keys(project.styleOverrides).length > 0;
  const styles = allStyles(userStyles);
  const activeWord = project.words.find((w) => time >= w.start && time < Math.max(w.end, w.start + 0.05));

  return (
    <>
      <header className="topbar">
        <div className="left">
          <button className="btn btn-ghost btn-sm" onClick={() => go({ name: 'home' })} aria-label="Início">
            <IconBack size={15} /> <span className="hide-sm">Início</span>
          </button>
        </div>
        <input className="title-input" value={project.name} aria-label="Nome do projeto" onChange={(e) => update({ name: e.target.value }, { record: false })} onBlur={() => void refresh()} />
        <div className="right">
          <button className="btn btn-primary" onClick={() => setExporting(true)}>
            <IconDownload size={15} /> Exportar
          </button>
        </div>
      </header>

      <div className="editor">
        <section className="panel p-left">
          <div className="toolstrip" role="tablist">
            <button className="tool" role="tab" aria-selected={leftTab === 'styles'} onClick={() => setLeftTab('styles')}>
              <IconPalette size={19} />
              Estilos
            </button>
            <button className="tool" role="tab" aria-selected={leftTab === 'text'} onClick={() => setLeftTab('text')}>
              <IconText size={19} />
              Texto
            </button>
            <button className="tool" onClick={() => go({ name: 'style-lab', returnTo: projectId })}>
              <IconWand size={19} />
              Copiar estilo
            </button>
          </div>
          <div className="panel-body">
            {leftTab === 'styles' ? (
              <>
                <div className="style-grid">
                  {styles.map((s) => (
                    <button
                      key={s.id}
                      className={`style-card${s.id === project.styleId ? ' selected' : ''}`}
                      onClick={() => update({ styleId: s.id, styleOverrides: {} })}
                      aria-pressed={s.id === project.styleId}
                    >
                      <span className="thumb">
                        <StylePreview style={s} background={s.thumbnail} />
                      </span>
                      <span className="name">
                        {s.name}
                        {!s.builtIn && <span className="tag">Meu</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <TranscriptEditor
                words={project.words}
                layout={layout}
                time={time}
                onChange={(words: Word[]) => update({ words }, { coalesce: true })}
                onSeek={(t) => player.current?.seek(t)}
                onToggleEmphasis={style.emphasisMode !== 'none' ? toggleEmphasis : null}
              />
            )}
          </div>
        </section>

        <section className="panel p-player">
          <div className="panel-head">
            <h3>Pré-visualização</h3>
            <span className="subtle hide-sm" style={{ fontSize: 12 }}>
              Arrasta a legenda para a mover · corrige palavras em <b>Texto</b>
            </span>
          </div>
          <VideoPreview ref={player} src={src} meta={project.meta} layout={layout} style={style} onTime={onTime} onPlaying={setPlaying} onMove={onMove} />
        </section>

        <section className="panel p-right">
          <div className="panel-head">
            <h3 className="accent">Detalhes</h3>
            <span className="row">
              {hasOverrides && (
                <button className="btn btn-sm btn-ghost" onClick={() => update({ styleOverrides: {} })}>
                  Repor
                </button>
              )}
              <button className="btn btn-sm" onClick={() => setSaveAs(true)} title="Guardar estes ajustes como um estilo novo">
                <IconStar size={13} /> Guardar estilo
              </button>
            </span>
          </div>
          <div className="panel-body">
            <StyleControls style={style} onChange={(p) => patchStyle(p)} onAiEmphasis={rerunEmphasis} aiBusy={aiBusy} />
          </div>
        </section>

        <section className="panel p-timeline">
          <Timeline
            file={file}
            duration={project.meta.duration}
            aspect={project.meta.width / project.meta.height}
            layout={layout}
            time={time}
            playing={playing}
            onSeek={(t) => player.current?.seek(t)}
            toolbar={
              <>
                <button className="btn btn-sm icon-btn btn-ghost" title="Desfazer (Ctrl+Z)" aria-label="Desfazer" disabled={!history.canUndo()} onClick={doUndo}>
                  <IconUndo size={16} />
                </button>
                <button className="btn btn-sm icon-btn btn-ghost" title="Refazer (Ctrl+Shift+Z)" aria-label="Refazer" disabled={!history.canRedo()} onClick={doRedo}>
                  <IconRedo size={16} />
                </button>
                <span className="sep" />
                <button className="btn btn-sm btn-ghost" title="Começar um bloco novo na palavra atual" onClick={splitHere}>
                  <IconSplit size={15} /> <span className="hide-sm">Dividir aqui</span>
                </button>
                {style.emphasisMode !== 'none' && activeWord && (
                  <button className="btn btn-sm btn-ghost" title="Marcar/desmarcar a palavra atual como palavra-chave" onClick={() => toggleEmphasis(activeWord.id)}>
                    <IconSerif size={15} /> <span className="hide-sm">Palavra-chave: “{activeWord.text.replace(/[^\p{L}\p{N}'-]/gu, '').slice(0, 14)}”</span>
                  </button>
                )}
              </>
            }
          />
        </section>
      </div>

      {exporting && <ExportDialog file={file} project={project} style={style} onClose={() => setExporting(false)} />}

      {saveAs && (
        <SaveStyleDialog
          initial={`${baseStyle!.name} (meu)`}
          onClose={() => setSaveAs(false)}
          onSave={async (name) => {
            const s: CaptionStyle = { ...style, id: uid('s'), name, builtIn: false, createdAt: Date.now(), thumbnail: baseStyle?.thumbnail };
            await saveStyle(s);
            update({ styleId: s.id, styleOverrides: {} });
            setSaveAs(false);
            notify('Estilo guardado.', 'success');
          }}
        />
      )}
    </>
  );
}

export function SaveStyleDialog({ initial, onClose, onSave }: { initial: string; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <Modal
      title="Guardar estilo"
      description="Fica disponível para todos os teus próximos vídeos."
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>
            Guardar
          </button>
        </>
      }
    >
      <input className="input" value={name} autoFocus aria-label="Nome do estilo" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim() && onSave(name.trim())} />
    </Modal>
  );
}
