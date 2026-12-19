import { lazy, Suspense, useRef, useState } from 'react';
import type { CaptionStyle } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { StylePreview } from '../components/StylePreview';
import { IconPlus, IconStar, IconTrash, IconUpload, IconWand } from '../components/icons';
import { Modal } from '../components/ui';
const NewProjectFlow = lazy(() => import('./NewProject').then((m) => ({ default: m.NewProjectFlow })));

const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v';

export function Home() {
  const { userStyles, projects, defaultStyleId, setDefaultStyle, go, deleteStyle } = useApp();
  const [drag, setDrag] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CaptionStyle | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const styles = allStyles(userStyles);
  const current = findStyle(userStyles, defaultStyleId);

  const pick = (f: File | undefined | null) => {
    if (f) setFile(f);
  };

  return (
    <main className="page">
      <div className="hero">
        <h1>Legendas automáticas para vídeos verticais</h1>
        <p>Carrega o vídeo, escolhe o estilo e exporta. Tudo grátis, direto no navegador.</p>
      </div>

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
          pick(e.dataTransfer.files?.[0]);
        }}
      >
        <span className="dz-icon">
          <IconUpload size={24} />
        </span>
        <strong>Carregar vídeo</strong>
        <span className="muted">Arrasta para aqui ou clica para escolher</span>
        <span className="dz-hint">MP4, MOV ou WebM · vertical 9:16</span>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>

      <div className="home-options">
        <a className="chip" href="#estilos">
          Estilo: <b>{current.name}</b>
        </a>
      </div>

      <section className="section" id="estilos">
        <div className="section-head">
          <div>
            <h2>Estilos</h2>
            <p>O estilo com a estrela é usado nos próximos vídeos.</p>
          </div>
        </div>
        <div className="style-grid">
          <button className="style-card add" onClick={() => go({ name: 'style-lab' })}>
            <div className="thumb">
              <div className="add-inner">
                <span className="plus">
                  <IconWand size={20} />
                </span>
                <b style={{ color: 'var(--text)', fontSize: 13.5 }}>Copiar estilo</b>
                <span>de um vídeo que gostes</span>
              </div>
            </div>
            <span className="name">
              <IconPlus size={14} /> Novo estilo
            </span>
          </button>
          {styles.map((s) => (
            <div key={s.id} className={`style-card${s.id === defaultStyleId ? ' selected' : ''}`}>
              <button
                className="thumb"
                style={{ padding: 0, width: '100%', display: 'block' }}
                aria-label={`Usar o estilo ${s.name}`}
                aria-pressed={s.id === defaultStyleId}
                onClick={() => setDefaultStyle(s.id)}
              >
                {s.id === defaultStyleId && (
                  <span className="badge">
                    <IconStar size={11} filled style={{ marginRight: 4, color: 'var(--accent)' }} /> Em uso
                  </span>
                )}
                <StylePreview style={s} background={s.thumbnail} />
              </button>
              {!s.builtIn && (
                <span className="menu">
                  <button className="btn btn-sm icon-btn" aria-label={`Apagar ${s.name}`} onClick={() => setConfirmDelete(s)}>
                    <IconTrash size={14} />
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

      {projects.length > 0 && (
        <section className="section">
          <div className="section-head">
            <h2>Recentes</h2>
          </div>
          <div className="recent-list">
            {projects.slice(0, 12).map((p) => (
              <button key={p.id} className="recent" onClick={() => go({ name: 'editor', projectId: p.id })}>
                {p.thumbnail ? <img src={p.thumbnail} alt="" /> : <img alt="" />}
                <span className="meta">
                  <div>{p.name}</div>
                  <span>
                    {new Date(p.updatedAt).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' })} · {Math.round(p.meta.duration)} s
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {file && (
        <Suspense fallback={null}>
          <NewProjectFlow file={file} onClose={() => setFile(null)} />
        </Suspense>
      )}

      {confirmDelete && (
        <Modal
          title={`Apagar "${confirmDelete.name}"?`}
          description="O estilo é removido deste navegador. Os vídeos já exportados não mudam."
          onClose={() => setConfirmDelete(null)}
          actions={
            <>
              <button className="btn" onClick={() => setConfirmDelete(null)}>
                Cancelar
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  await deleteStyle(confirmDelete.id);
                  setConfirmDelete(null);
                }}
              >
                Apagar
              </button>
            </>
          }
        />
      )}
    </main>
  );
}
