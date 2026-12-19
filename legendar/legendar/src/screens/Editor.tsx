import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CaptionStyle, Project, Word } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { projectsDb, uid } from '../lib/store/db';
import { layoutCaptions } from '../lib/captions/layout';
import { VideoPreview, type PlayerHandle } from '../components/VideoPreview';
import { TranscriptEditor } from '../components/TranscriptEditor';
import { StyleControls } from '../components/StyleControls';
import { StylePreview } from '../components/StylePreview';
import { IconBack, IconDownload, IconStar } from '../components/icons';
import { Modal } from '../components/ui';
import { ExportDialog } from './ExportDialog';

export function Editor({ projectId }: { projectId: string }) {
  const { go, userStyles, notify, saveStyle, refresh } = useApp();
  const [project, setProject] = useState<Project | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [file, setFile] = useState<Blob | null>(null);
  const [tab, setTab] = useState<'style' | 'text'>('style');
  const [time, setTime] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [saveAs, setSaveAs] = useState(false);
  const player = useRef<PlayerHandle>(null);

  // Carrega projeto e vídeo do IndexedDB.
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

  // Guarda alterações com um pequeno atraso.
  const saveTimer = useRef<number>(0);
  const persist = useCallback((p: Project) => {
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void projectsDb.put({ ...p, updatedAt: Date.now() }), 400);
  }, []);
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const updateProject = useCallback(
    (patch: Partial<Project>) => {
      setProject((p) => {
        if (!p) return p;
        const next = { ...p, ...patch };
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const baseStyle = useMemo(() => (project ? findStyle(userStyles, project.styleId) : null), [project, userStyles]);
  const style: CaptionStyle | null = useMemo(
    () => (baseStyle ? { ...baseStyle, ...(project?.styleOverrides ?? {}) } : null),
    [baseStyle, project?.styleOverrides],
  );
  const layout = useMemo(
    () => (project && style ? layoutCaptions(project.words, style, project.meta.width, project.meta.height) : null),
    [project, style],
  );

  const onTime = useCallback((t: number) => setTime(t), []);

  // Atalho: espaço para tocar/pausar (fora de campos de texto).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(el.tagName)) {
        e.preventDefault();
        player.current?.toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!project || !src || !style || !layout || !file) {
    return (
      <div className="editor" style={{ placeItems: 'center', display: 'grid' }}>
        <span className="spinner" style={{ width: 22, height: 22 }} />
      </div>
    );
  }

  const hasOverrides = !!project.styleOverrides && Object.keys(project.styleOverrides).length > 0;
  const styles = allStyles(userStyles);

  return (
    <>
      <header className="topbar">
        <button className="btn btn-ghost btn-sm" onClick={() => go({ name: 'home' })}>
          <IconBack size={16} /> <span className="hide-sm">Início</span>
        </button>
        <input
          className="input"
          value={project.name}
          aria-label="Nome do projeto"
          onChange={(e) => updateProject({ name: e.target.value })}
          onBlur={() => void refresh()}
          style={{ maxWidth: 260, background: 'transparent', borderColor: 'transparent', fontWeight: 600 }}
        />
        <div className="spacer" />
        <button className="btn btn-primary" onClick={() => setExporting(true)}>
          <IconDownload size={16} /> Exportar
        </button>
      </header>

      <div className="editor">
        <div className="stage">
          <VideoPreview ref={player} src={src} meta={project.meta} layout={layout} style={style} onTime={onTime} />
        </div>

        <aside className="panel">
          <div className="tabs" role="tablist">
            <button className="tab" role="tab" aria-selected={tab === 'style'} onClick={() => setTab('style')}>
              Estilo
            </button>
            <button className="tab" role="tab" aria-selected={tab === 'text'} onClick={() => setTab('text')}>
              Texto
            </button>
          </div>
          <div className="panel-body">
            {tab === 'style' ? (
              <>
                <div className="style-strip">
                  {styles.map((s) => (
                    <button
                      key={s.id}
                      className={`style-card${s.id === project.styleId ? ' selected' : ''}`}
                      onClick={() => updateProject({ styleId: s.id, styleOverrides: {} })}
                      aria-pressed={s.id === project.styleId}
                    >
                      <span className="thumb">
                        <StylePreview style={s} background={s.thumbnail} aspect={1} />
                      </span>
                      <span className="name">{s.name}</span>
                    </button>
                  ))}
                </div>
                <div className="row" style={{ marginTop: 14 }}>
                  <button className="btn btn-sm" style={{ flex: 1 }} onClick={() => setSaveAs(true)}>
                    <IconStar size={14} /> Guardar como estilo
                  </button>
                  {hasOverrides && (
                    <button className="btn btn-sm btn-ghost" onClick={() => updateProject({ styleOverrides: {} })}>
                      Repor
                    </button>
                  )}
                </div>
                <StyleControls style={style} onChange={(p) => updateProject({ styleOverrides: { ...(project.styleOverrides ?? {}), ...p } })} />
              </>
            ) : (
              <TranscriptEditor
                words={project.words}
                layout={layout}
                time={time}
                onChange={(words: Word[]) => updateProject({ words })}
                onSeek={(t) => player.current?.seek(t)}
              />
            )}
          </div>
        </aside>
      </div>

      {exporting && <ExportDialog file={file} project={project} style={style} onClose={() => setExporting(false)} />}

      {saveAs && (
        <SaveStyleDialog
          initial={`${baseStyle!.name} (meu)`}
          onClose={() => setSaveAs(false)}
          onSave={async (name) => {
            const s: CaptionStyle = { ...style, id: uid('s'), name, builtIn: false, createdAt: Date.now(), thumbnail: baseStyle?.thumbnail };
            await saveStyle(s);
            updateProject({ styleId: s.id, styleOverrides: {} });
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
