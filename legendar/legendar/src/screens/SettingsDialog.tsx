import { useEffect, useState } from 'react';
import { useApp } from '../lib/store/app';
import { cloudHealth } from '../lib/health';
import { Modal, Option } from '../components/ui';

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const { settings, setSettings } = useApp();
  const [cloud, setCloud] = useState<boolean | null>(null);
  useEffect(() => {
    cloudHealth().then((h) => {
      setCloud(h.cloud);
    });
  }, []);

  return (
    <Modal title="Definições" onClose={onClose} actions={<button className="btn btn-primary" onClick={onClose}>Feito</button>}>
      <div className="group-title" style={{ marginTop: 4 }}>
        <span>Motor de transcrição</span>
      </div>
      <div role="radiogroup" aria-label="Motor de transcrição">
        <Option
          checked={settings.engine === 'cloud'}
          onClick={() => setSettings({ engine: 'cloud' })}
          title="Nuvem (grátis)"
          aside={cloud === null ? null : cloud ? <span className="pill ok">Ativo</span> : <span className="pill warn">Não configurado</span>}
        >
          Whisper Large v3 no plano gratuito do Groq. Mais preciso e muito rápido.
        </Option>
        <Option checked={settings.engine === 'local'} onClick={() => setSettings({ engine: 'local' })} title="Local (privado)">
          Corre no teu computador; nada sai daqui. Mais lento, precisa de descarregar o modelo uma vez.
        </Option>
      </div>

      {settings.engine === 'local' && (
        <>
          <div className="group-title" style={{ marginTop: 18 }}>
            <span>Modelo local</span>
          </div>
          <div role="radiogroup" aria-label="Modelo local">
            <Option checked={settings.localModel === 'base'} onClick={() => setSettings({ localModel: 'base' })} title="Rápido · ~200 MB">
              Bom para fala clara.
            </Option>
            <Option checked={settings.localModel === 'small'} onClick={() => setSettings({ localModel: 'small' })} title="Preciso · ~590 MB">
              Melhor com sotaques e ruído. Recomendado com placa gráfica (WebGPU).
            </Option>
          </div>
        </>
      )}
      <div className="group-title" style={{ marginTop: 18 }}>
        <span>Copiar estilo</span>
      </div>
      <div className="engine-status">
        <div>
          <b>Medição ao píxel (sem IA de visão)</b>
          <span>Cores, tamanho, posição, sombra, linhas e animação são medidos no próprio vídeo. A transcrição do áudio ajuda a ler o texto.</span>
          <span className="pill ok">Sempre</span>
        </div>
        <div>
          <b>Reconhecedor de fontes + criação de fontes</b>
          <span>No teu navegador: +2200 fontes (Google, livres, Fontshare e as do aparelho); se a fonte não existir, cria-a a partir do vídeo.</span>
          <span className="pill ok">Sempre</span>
        </div>
      </div>
      {cloud === false && settings.engine === 'cloud' && (
        <div className="notice warn" style={{ marginTop: 10 }}>
          O servidor ainda não tem a chave GROQ_API_KEY. Até lá, o site usa o motor local automaticamente.
        </div>
      )}
      <p className="subtle" style={{ margin: '16px 0 0', fontSize: 12 }}>
        Versão publicada em {__APP_VERSION__}
      </p>
    </Modal>
  );
}
