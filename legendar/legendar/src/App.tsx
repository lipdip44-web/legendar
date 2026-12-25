import { lazy, Suspense, useEffect, useState } from 'react';
import { useApp } from './lib/store/app';
import { requestPersistence } from './lib/store/db';
import { useAppViewport } from './lib/device';
import { Home } from './screens/Home';
import { SettingsDialog } from './screens/SettingsDialog';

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
  const { screen, refresh, toast } = useApp();
  const [settings, setSettings] = useState(false);
  const blocked = unsupportedReason();
  useAppViewport();

  useEffect(() => {
    requestPersistence();
  }, []);
  // Ao abrir o site e sempre que se volta ao início: lista atualizada e limpeza dos projetos antigos.
  useEffect(() => {
    if (screen.name === 'home') void refresh();
  }, [screen.name, refresh]);

  return (
    <div className="app">

      {blocked ? (
        <main style={{ maxWidth: 520, margin: '40px auto', padding: 20 }}>
          <div className="notice warn">{blocked}</div>
        </main>
      ) : screen.name === 'home' ? (
        <Home onSettings={() => setSettings(true)} />
      ) : (
        <Suspense fallback={<Loading />}>
          {screen.name === 'editor' ? <Editor key={screen.projectId} projectId={screen.projectId} /> : <StyleLab returnTo={screen.returnTo} />}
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
