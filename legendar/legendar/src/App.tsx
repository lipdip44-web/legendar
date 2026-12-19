import { lazy, Suspense, useEffect, useState } from 'react';
import { useApp } from './lib/store/app';
import { requestPersistence } from './lib/store/db';
import { Home } from './screens/Home';
import { SettingsDialog } from './screens/SettingsDialog';
import { IconSettings, Logo } from './components/icons';

const Editor = lazy(() => import('./screens/Editor').then((m) => ({ default: m.Editor })));
const StyleLab = lazy(() => import('./screens/StyleLab').then((m) => ({ default: m.StyleLab })));

const Loading = () => (
  <div style={{ display: 'grid', placeItems: 'center', height: '60vh' }}>
    <span className="spinner" style={{ width: 22, height: 22 }} />
  </div>
);

function unsupportedReason(): string | null {
  if (typeof VideoEncoder === 'undefined' || typeof VideoDecoder === 'undefined') {
    return 'Este navegador não suporta edição de vídeo (WebCodecs). Usa o Chrome, Edge ou Safari 17+ atualizados.';
  }
  if (typeof OffscreenCanvas === 'undefined') return 'Este navegador é demasiado antigo. Atualiza o Chrome ou o Edge.';
  return null;
}

export default function App() {
  const { screen, go, refresh, toast } = useApp();
  const [settings, setSettings] = useState(false);
  const blocked = unsupportedReason();

  useEffect(() => {
    void refresh();
    requestPersistence();
  }, [refresh]);

  return (
    <div className="app">
      {screen.name === 'home' && (
        <header className="topbar">
          <div className="left">
            <button className="brand" onClick={() => go({ name: 'home' })} aria-label="Legendar, início">
              <Logo />
              Legendar
            </button>
          </div>
          <span />
          <div className="right">
            <button className="btn btn-ghost icon-btn" onClick={() => setSettings(true)} aria-label="Definições">
              <IconSettings size={17} />
            </button>
          </div>
        </header>
      )}

      {blocked ? (
        <main style={{ maxWidth: 520, margin: '40px auto', padding: 20 }}>
          <div className="notice warn">{blocked}</div>
        </main>
      ) : screen.name === 'home' ? (
        <Home onSettings={() => setSettings(true)} />
      ) : (
        <Suspense fallback={<Loading />}>
          {screen.name === 'editor' ? <Editor key={screen.projectId} projectId={screen.projectId} /> : <StyleLab />}
        </Suspense>
      )}

      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
      {toast && (
        <div className={`toast ${toast.tone === 'error' ? 'error' : ''}`} role="status">
          {toast.text}
        </div>
      )}
    </div>
  );
}
