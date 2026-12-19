import { lazy, Suspense, useRef, useState } from 'react';
import type { CaptionStyle, Project } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { projectsDb } from '../lib/store/db';
import { StylePreview } from '../components/StylePreview';
import { IconFolder, IconHome, IconPalette, IconPlus, IconSettings, IconStar, IconTrash, IconWand } from '../components/icons';
import { Modal } from '../components/ui';

const NewProjectFlow = lazy(() => import('./NewProject').then((m) => ({ default: m.NewProjectFlow })));
const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v';

export function Home({ onSettings }: { onSettings: () => void }) {
  const { userStyles, projects, defaultStyleId, setDefaultStyle, go, deleteStyle, refresh } = useApp();
  const [drag, setDrag] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [confirmStyle, setConfirmStyle] = useState<CaptionStyle | null>(null);
  const [confirmProject, setConfirmProject] = useState<Project | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const styles = allStyles(userStyles);
  const current = findStyle(userStyles, defaultStyleId);
  const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="home">
      <nav className="panel sidenav" aria-label="Navegação">
        <button className="navitem on" onClick={() => scrollTo('top')}>
          <IconHome size={17} /> Início
        </button>
        <button className="navitem" onClick={() => scrollTo('estilos')}>
          <IconPalette size={17} /> Estilos
        </button>
        <button className="navitem" onClick={() => scrollTo('projetos')}>
          <IconFolder size={17} /> Projetos
        </button>
        <button className="navitem" onClick={() => go({ name: 'style-lab' })}>
          <IconWand size={17} /> Copiar estilo
        </button>
        <div style={{ flex: 1 }} />
        <div className="sep" />
        <button className="navitem" onClick={onSettings}>
          <IconSettings size={17} /> Definições
        </button>
      </nav>

      <main className="panel home-main">
        <div className="home-inner" id="top">
          <div className="hello">
            <h1>Legendas que prendem a atenção</h1>
            <p>Carrega um vídeo vertical e recebe legendas animadas palavra a palavra, no estilo que escolheres.</p>
          </div>

          <div className="create">
            <div
              className={`dropzone${drag ? ' drag' : ''}`}
              role="button"
              tabIndex={0}
              aria-label="Carregar vídeo"
              onClick={() => input.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                const f = e.dataTransfer.files?.[0];
                if (f) setFile(f);
              }}
            >
              <span className="dz-icon">
                <IconPlus size={26} strokeWidth={2.4} />
              </span>
              <span>
                <strong>Novo projeto</strong>
                <span className="dz-hint">Arrasta um vídeo para aqui ou clica para escolher · MP4, MOV, WebM</span>
                <span className="dz-hint">
                  Estilo: <b className="accent">{current.name}</b>
                </span>
              </span>
              <input
                ref={input}
                type="file"
                accept={ACCEPT}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) setFile(f);
                }}
              />
            </div>
            <div className="quick">
              <button className="quick-card" onClick={() => go({ name: 'style-lab' })}>
                <span className="qi">
                  <IconWand size={19} />
                </span>
                <span>
                  <b>Copiar estilo de um vídeo</b>
                  <span>Fonte, cores, palavras-chave e animação</span>
                </span>
              </button>
              <button className="quick-card" onClick={() => scrollTo('estilos')}>
                <span className="qi">
                  <IconPalette size={19} />
                </span>
                <span>
                  <b>Escolher estilo</b>
                  <span>{styles.length} estilos prontos a usar</span>
                </span>
              </button>
            </div>
          </div>

          <section className="section" id="estilos">
            <div className="section-head">
              <div>
                <h2>Estilos</h2>
                <p>Clica para usar nos próximos vídeos · passa o rato para ver a animação</p>
              </div>
            </div>
            <div className="style-grid">
              <button className="style-card add" onClick={() => go({ name: 'style-lab' })}>
                <span className="thumb">
                  <span className="add-inner">
                    <span className="plus">
                      <IconWand size={18} />
                    </span>
                    <b>Copiar estilo</b>
                    <span>de um vídeo de que gostes</span>
                  </span>
                </span>
                <span className="name">Novo estilo</span>
              </button>
              {styles.map((s) => (
                <div key={s.id} className={`style-card${s.id === defaultStyleId ? ' selected' : ''}`}>
                  <button className="thumb" aria-label={`Usar o estilo ${s.name}`} aria-pressed={s.id === defaultStyleId} onClick={() => setDefaultStyle(s.id)}>
                    {s.id === defaultStyleId && (
                      <span className="badge">
                        <IconStar size={10} filled /> Em uso
                      </span>
                    )}
                    <StylePreview style={s} background={s.thumbnail} />
                  </button>
                  {!s.builtIn && (
                    <span className="menu">
                      <button className="btn btn-sm icon-btn" aria-label={`Apagar ${s.name}`} onClick={() => setConfirmStyle(s)}>
                        <IconTrash size={13} />
                      </button>
                    </span>
                  )}
                  <span className="name">
                    {s.name}
                    {!s.builtIn && <span className="tag">Meu</span>}
                  </span>
                </div>
              ))}
            </div>
          </section>

          <section className="section" id="projetos">
            <div className="section-head">
              <div>
                <h2>Projetos</h2>
                <p>Guardados neste navegador</p>
              </div>
            </div>
            {projects.length === 0 ? (
              <div className="empty panel" style={{ background: 'var(--panel-2)' }}>
                Ainda não há projetos. Carrega o teu primeiro vídeo acima.
              </div>
            ) : (
              <div className="projects">
                {projects.map((p) => (
                  <div key={p.id} className="project">
                    <button className="pthumb" style={{ border: 0, padding: 0 }} onClick={() => go({ name: 'editor', projectId: p.id })} aria-label={`Abrir ${p.name}`}>
                      {p.thumbnail ? <img src={p.thumbnail} alt="" /> : null}
                      <span className="dur">{fmtDur(p.meta.duration)}</span>
                    </button>
                    <span className="menu">
                      <button className="btn btn-sm icon-btn" aria-label={`Apagar ${p.name}`} onClick={() => setConfirmProject(p)}>
                        <IconTrash size={13} />
                      </button>
                    </span>
                    <span className="pname">{p.name}</span>
                    <span className="pdate">{new Date(p.updatedAt).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' })}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>

      {file && (
        <Suspense fallback={null}>
          <NewProjectFlow file={file} onClose={() => setFile(null)} />
        </Suspense>
      )}

      {confirmStyle && (
        <Modal
          title={`Apagar "${confirmStyle.name}"?`}
          description="O estilo é removido deste navegador. Os vídeos já exportados não mudam."
          onClose={() => setConfirmStyle(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmStyle(null)}>
                Cancelar
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await deleteStyle(confirmStyle.id);
                  setConfirmStyle(null);
                }}
              >
                Apagar
              </button>
            </>
          }
        />
      )}
      {confirmProject && (
        <Modal
          title={`Apagar "${confirmProject.name}"?`}
          description="O projeto e o vídeo guardado neste navegador são removidos. Não dá para desfazer."
          onClose={() => setConfirmProject(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmProject(null)}>
                Cancelar
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await projectsDb.remove(confirmProject.id);
                  await refresh();
                  setConfirmProject(null);
                }}
              >
                Apagar
              </button>
            </>
          }
        />
      )}
    </div>
  );
}

function fmtDur(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${Math.round(s - m * 60)
    .toString()
    .padStart(2, '0')}`;
}
