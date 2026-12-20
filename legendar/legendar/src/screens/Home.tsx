import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { CaptionStyle, Project } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { projectsDb } from '../lib/store/db';
import { StylePreview } from '../components/StylePreview';
import {
  IconArrowRight,
  IconFolder,
  IconGlobe,
  IconHome,
  IconPalette,
  IconPlus,
  IconSettings,
  IconStack,
  IconStar,
  IconTrash,
  IconWand,
  IconX,
  Logo,
} from '../components/icons';
import { Modal } from '../components/ui';
import { LANGS } from '../lib/langs';

const NewProjectFlow = lazy(() => import('./NewProject').then((m) => ({ default: m.NewProjectFlow })));
const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v';

type Tab = 'estilos' | 'meus' | 'projetos';

export function Home({ onSettings }: { onSettings: () => void }) {
  const { userStyles, projects, defaultStyleId, setDefaultStyle, go, deleteStyle, refresh, settings, setSettings } = useApp();
  const [drag, setDrag] = useState(false);
  const [picked, setPicked] = useState<File | null>(null);
  const [running, setRunning] = useState<File | null>(null);
  const [tab, setTab] = useState<Tab>('estilos');
  const [confirmStyle, setConfirmStyle] = useState<CaptionStyle | null>(null);
  const [confirmProject, setConfirmProject] = useState<Project | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLDivElement>(null);
  const styles = allStyles(userStyles);
  const current = findStyle(userStyles, defaultStyleId);
  const builtIn = useMemo(() => styles.filter((s) => s.builtIn), [styles]);
  const mine = useMemo(() => styles.filter((s) => !s.builtIn), [styles]);

  const choose = () => input.current?.click();
  const showTab = (t: Tab) => {
    setTab(t);
    gallery.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const create = () => picked && (setRunning(picked), setPicked(null));

  return (
    <div className="home">
      <nav className="sidenav" aria-label="Navegação">
        <button className="brand side-brand" onClick={() => go({ name: 'home' })} aria-label="Legendar, início">
          <Logo />
          Legendar
        </button>
        <button className="navitem on" onClick={() => document.getElementById('top')?.scrollIntoView({ behavior: 'smooth' })}>
          <IconHome size={17} /> Início
        </button>
        <button className="navitem" onClick={() => showTab('estilos')}>
          <IconPalette size={17} /> Estilos
        </button>
        <button className="navitem" onClick={() => go({ name: 'style-lab' })}>
          <IconWand size={17} /> Copiar estilo
        </button>

        <div className="label">Projetos</div>
        <div className="side-projects">
          {projects.length === 0 ? (
            <span className="side-empty">Os teus vídeos aparecem aqui</span>
          ) : (
            projects.slice(0, 12).map((p) => (
              <button key={p.id} className="side-project" onClick={() => go({ name: 'editor', projectId: p.id })} title={p.name}>
                <span className="sp-thumb">{p.thumbnail ? <img src={p.thumbnail} alt="" loading="lazy" /> : <IconFolder size={13} />}</span>
                <span className="sp-text">
                  <span className="sp-name">{p.name}</span>
                  <span className="sp-time">{timeAgo(p.updatedAt)}</span>
                </span>
              </button>
            ))
          )}
        </div>

        <div className="sep" />
        <button className="navitem" onClick={onSettings} aria-label="Definições">
          <IconSettings size={17} /> <span className="nav-lbl">Definições</span>
        </button>
      </nav>

      <main className="home-main" id="top">
        <section className="hero">
          <div className="hero-glow" aria-hidden="true" />
          <p className="hero-kicker">Bem-vindo ao Legendar</p>
          <h1>O que queres legendar hoje?</h1>

          <div
            className={`composer${drag ? ' drag' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files?.[0];
              if (f) setPicked(f);
            }}
          >
            {picked ? (
              <div className="file-chip">
                <span className="fc-icon">
                  <IconStack size={18} />
                </span>
                <span className="fc-text">
                  <b>{picked.name}</b>
                  <span>{(picked.size / 1024 / 1024).toFixed(1)} MB · pronto a legendar</span>
                </span>
                <button className="btn btn-ghost icon-btn btn-sm" aria-label="Remover vídeo" onClick={() => setPicked(null)}>
                  <IconX size={15} />
                </button>
              </div>
            ) : (
              <button className="add-media" onClick={choose}>
                <span className="am-icon">
                  <IconStack size={22} />
                </span>
                <span className="am-text">
                  <b>Adicionar vídeo</b>
                  <span>A gente cuida do resto · arrasta para aqui ou clica · MP4, MOV, WebM</span>
                </span>
              </button>
            )}

            <div className="composer-bar">
              <button className="chip-btn round" onClick={choose} aria-label="Escolher vídeo">
                <IconPlus size={16} strokeWidth={2.4} />
              </button>
              <label className="chip-btn">
                <IconGlobe size={15} />
                <select value={settings.language} onChange={(e) => setSettings({ language: e.target.value })} aria-label="Língua do vídeo">
                  {LANGS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="chip-btn" onClick={() => showTab('estilos')} title="Mudar o estilo">
                <IconPalette size={15} /> {current.name}
              </button>
              <span style={{ flex: 1 }} />
              <button className="btn btn-primary create-btn" disabled={!picked} onClick={create}>
                Criar <IconArrowRight size={16} />
              </button>
            </div>
            <input
              ref={input}
              type="file"
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) setPicked(f);
              }}
            />
          </div>
        </section>

        <section className="gallery" ref={gallery}>
          <div className="pill-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'estilos'} className={tab === 'estilos' ? 'on' : ''} onClick={() => setTab('estilos')}>
              Estilos
            </button>
            <button role="tab" aria-selected={tab === 'meus'} className={tab === 'meus' ? 'on' : ''} onClick={() => setTab('meus')}>
              Os meus estilos{mine.length ? ` · ${mine.length}` : ''}
            </button>
            <button role="tab" aria-selected={tab === 'projetos'} className={tab === 'projetos' ? 'on' : ''} onClick={() => setTab('projetos')}>
              Projetos{projects.length ? ` · ${projects.length}` : ''}
            </button>
          </div>

          {tab !== 'projetos' && (
            <div className="style-grid">
              {tab === 'meus' && (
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
              )}
              {(tab === 'estilos' ? builtIn : mine).map((s) => (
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
                  <span className="name">{s.name}</span>
                </div>
              ))}
            </div>
          )}

          {tab === 'projetos' &&
            (projects.length === 0 ? (
              <div className="empty">Ainda não há projetos. Adiciona o teu primeiro vídeo acima.</div>
            ) : (
              <div className="projects">
                {projects.map((p) => (
                  <div key={p.id} className="project">
                    <button className="pthumb" style={{ border: 0, padding: 0 }} onClick={() => go({ name: 'editor', projectId: p.id })} aria-label={`Abrir ${p.name}`}>
                      {p.thumbnail ? <img src={p.thumbnail} alt="" loading="lazy" /> : null}
                      <span className="dur">{fmtDur(p.meta.duration)}</span>
                    </button>
                    <span className="menu">
                      <button className="btn btn-sm icon-btn" aria-label={`Apagar ${p.name}`} onClick={() => setConfirmProject(p)}>
                        <IconTrash size={13} />
                      </button>
                    </span>
                    <span className="pname">{p.name}</span>
                    <span className="pdate">{timeAgo(p.updatedAt)}</span>
                  </div>
                ))}
              </div>
            ))}
        </section>
      </main>

      {running && (
        <Suspense fallback={null}>
          <NewProjectFlow file={running} skipConfirm onClose={() => setRunning(null)} />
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

function timeAgo(ts: number) {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'agora mesmo';
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 30) return d === 1 ? 'ontem' : `há ${d} dias`;
  return new Date(ts).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' });
}

function fmtDur(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${Math.round(s - m * 60)
    .toString()
    .padStart(2, '0')}`;
}
