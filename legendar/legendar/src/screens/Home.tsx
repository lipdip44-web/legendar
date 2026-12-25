import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { CaptionStyle } from '../lib/types';
import { allStyles, findStyle, useApp } from '../lib/store/app';
import { ProjectsTab } from '../components/ProjectsTab';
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
import { formatTime, Modal } from '../components/ui';
import { LANGS } from '../lib/langs';
import { useBack, useMobile } from '../lib/device';

const NewProjectFlow = lazy(() => import('./NewProject').then((m) => ({ default: m.NewProjectFlow })));
const ACCEPT = 'video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v';

type Tab = 'estilos' | 'meus' | 'projetos';

export function Home({ onSettings }: { onSettings: () => void }) {
  const { userStyles, projects, defaultStyleId, setDefaultStyle, go, deleteStyle, settings, setSettings } = useApp();
  const [drag, setDrag] = useState(false);
  const [picked, setPicked] = useState<File | null>(null);
  const [running, setRunning] = useState<File | null>(null);
  const [tab, setTab] = useState<Tab>('estilos');
  const [confirmStyle, setConfirmStyle] = useState<CaptionStyle | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLDivElement>(null);
  const styles = allStyles(userStyles);
  const current = findStyle(userStyles, defaultStyleId);
  const builtIn = useMemo(() => styles.filter((s) => s.builtIn), [styles]);
  const mine = useMemo(() => styles.filter((s) => !s.builtIn), [styles]);

  const mobile = useMobile();
  // No telemóvel cada separador é um ecrã próprio, como numa app.
  const [view, setView] = useState<'inicio' | 'estilos' | 'projetos'>('inicio');
  const open = (v: typeof view) => {
    setView(v);
    if (v === 'projetos') setTab('projetos');
    else if (tab === 'projetos' || v === 'inicio') setTab('estilos');
    window.scrollTo({ top: 0 });
  };
  useBack(() => open('inicio'), mobile && view !== 'inicio');

  const choose = () => {
    if (mobile && view !== 'inicio') open('inicio');
    input.current?.click();
  };
  const showTab = (t: Tab) => {
    if (mobile) {
      setTab(t);
      setView(t === 'projetos' ? 'projetos' : 'estilos');
      window.scrollTo({ top: 0 });
      return;
    }
    setTab(t);
    gallery.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const create = () => picked && (setRunning(picked), setPicked(null));

  return (
    <div className={`home${mobile ? ` v-${view}` : ''}`}>
      {mobile && (
        <>
          <header className="m-head">
            {view === 'inicio' ? (
              <span className="brand">
                <Logo />
                Legendar
              </span>
            ) : (
              <h1>{view === 'estilos' ? 'Estilos' : 'Projetos'}</h1>
            )}
            <button className="btn icon-btn btn-ghost" onClick={onSettings} aria-label="Definições">
              <IconSettings size={21} />
            </button>
          </header>
          {picked && view !== 'inicio' && (
            <button className="btn btn-primary m-create" onClick={create}>
              Criar com {current.name} <IconArrowRight size={17} />
            </button>
          )}
          <nav className="m-tabs" aria-label="Navegação">
            <button aria-current={view === 'inicio' ? 'page' : undefined} onClick={() => open('inicio')}>
              <IconHome size={22} /> Início
            </button>
            <button aria-current={view === 'estilos' ? 'page' : undefined} onClick={() => open('estilos')}>
              <IconPalette size={22} /> Estilos
            </button>
            <button className="m-add" onClick={choose} aria-label="Novo vídeo">
              <span>
                <IconPlus size={24} strokeWidth={2.4} />
              </span>
            </button>
            <button aria-current={view === 'projetos' ? 'page' : undefined} onClick={() => open('projetos')}>
              <IconFolder size={22} /> Projetos
            </button>
            <button onClick={() => go({ name: 'style-lab' })}>
              <IconWand size={22} /> Copiar estilo
            </button>
          </nav>
        </>
      )}
      {!mobile && (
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
      )}

      <main className="home-main" id="top">
        <section className="hero" hidden={mobile && view !== 'inicio'}>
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
                  <span>{mobile ? 'Toca para escolher da galeria · MP4, MOV, WebM' : 'A gente cuida do resto · arrasta para aqui ou clica · MP4, MOV, WebM'}</span>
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

        {mobile && view === 'inicio' && projects.length > 0 && (
          <section className="m-recent" aria-label="Projetos recentes">
            <header>
              <h2>Continuar</h2>
              <button className="day-all" onClick={() => open('projetos')}>
                Ver todos
              </button>
            </header>
            <div className="m-strip">
              {projects.slice(0, 10).map((p) => (
                <button key={p.id} className="project" onClick={() => go({ name: 'editor', projectId: p.id })} aria-label={`Abrir ${p.name}`}>
                  <span className="pthumb">
                    {p.thumbnail && <img src={p.thumbnail} alt="" loading="lazy" />}
                    <span className="dur">{formatTime(p.meta.duration)}</span>
                  </span>
                  <span className="pname">{p.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="gallery" ref={gallery}>
          {mobile && view === 'inicio' && <h2 className="m-title">Escolhe o estilo das legendas</h2>}
          <div className="pill-tabs" role="tablist" hidden={mobile && view === 'projetos'}>
            <button role="tab" aria-selected={tab === 'estilos'} className={tab === 'estilos' ? 'on' : ''} onClick={() => setTab('estilos')}>
              Estilos
            </button>
            <button role="tab" aria-selected={tab === 'meus'} className={tab === 'meus' ? 'on' : ''} onClick={() => setTab('meus')}>
              Os meus estilos{mine.length ? ` · ${mine.length}` : ''}
            </button>
            <button hidden={mobile} role="tab" aria-selected={tab === 'projetos'} className={tab === 'projetos' ? 'on' : ''} onClick={() => setTab('projetos')}>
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

          {tab === 'projetos' && <ProjectsTab projects={projects} />}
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
