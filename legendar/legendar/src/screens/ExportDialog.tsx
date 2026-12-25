import { useEffect, useRef, useState } from 'react';
import type { CaptionStyle, Project } from '../lib/types';
import { useApp } from '../lib/store/app';
import { exportVideo, type ExportJob } from '../lib/media/export';
import { downloadBlob, toSrt } from '../lib/captions/srt';
import { isIOS, isTouch, useWakeLock } from '../lib/device';
import { IconShare } from '../components/icons';
import { Modal, Option } from '../components/ui';

type Phase = { kind: 'idle' } | { kind: 'running'; p: number; startedAt: number } | { kind: 'done'; blob: Blob } | { kind: 'error'; message: string };

export function ExportDialog({ file, project, style, onClose }: { file: Blob; project: Project; style: CaptionStyle; onClose: () => void }) {
  const { settings, setSettings } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const job = useRef<ExportJob | null>(null);
  const base = project.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'video';
  const bigger = Math.min(project.meta.width, project.meta.height) > 1080;

  useWakeLock(phase.kind === 'running');
  const name = `${base} legendado.mp4`;

  useEffect(() => () => job.current?.cancel(), []);

  const start = () => {
    const startedAt = performance.now();
    setPhase({ kind: 'running', p: 0, startedAt });
    const j = exportVideo(file, project.words, style, project.meta, settings.exportQuality, (p) =>
      setPhase((ph) => (ph.kind === 'running' ? { ...ph, p } : ph)),
    );
    job.current = j;
    j.promise
      .then((blob) => {
        setPhase({ kind: 'done', blob });
        // No iPhone o vídeo guarda-se pelo botão (a folha de partilha tem "Guardar vídeo").
        if (!isIOS()) downloadBlob(blob, name);
      })
      .catch((e: Error) => setPhase({ kind: 'error', message: e.message }));
  };

  const srt = () => downloadBlob(new Blob([toSrt(project.words, style, project.meta.width, project.meta.height)], { type: 'text/plain' }), `${base}.srt`);

  if (phase.kind === 'running') {
    const elapsed = (performance.now() - phase.startedAt) / 1000;
    const eta = phase.p > 0.05 ? Math.max(0, (elapsed / phase.p) * (1 - phase.p)) : null;
    return (
      <Modal
        title="A exportar o vídeo…"
        description="Mantém o Legendar aberto até acabar. O vídeo é criado no teu aparelho."
        actions={
          <button
            className="btn"
            onClick={() => {
              job.current?.cancel();
              setPhase({ kind: 'idle' });
            }}
          >
            Cancelar
          </button>
        }
      >
        <div className="row" style={{ justifyContent: 'space-between', fontSize: 13.5 }}>
          <span className="muted">{Math.round(phase.p * 100)}%</span>
          <span className="subtle">{eta !== null ? `falta ~${Math.ceil(eta)} s` : 'a começar'}</span>
        </div>
        <div className="bar">
          <div style={{ width: `${Math.max(2, phase.p * 100)}%` }} />
        </div>
      </Modal>
    );
  }

  if (phase.kind === 'done') {
    const video = new File([phase.blob], name, { type: 'video/mp4' });
    // Folha de partilha do telemóvel: enviar direto para as apps ou guardar na galeria.
    const canShare = isTouch() && !!navigator.canShare?.({ files: [video] });
    const share = () =>
      navigator.share({ files: [video] }).catch((e: Error) => {
        if (e.name !== 'AbortError') downloadBlob(phase.blob, name);
      });
    return (
      <Modal
        title="Vídeo pronto"
        description={canShare ? 'Partilha com o TikTok, Instagram ou WhatsApp, ou guarda na galeria.' : 'O download começou. Se não começou, usa o botão abaixo.'}
        onClose={onClose}
        actions={
          <>
            <button className="btn" onClick={srt}>
              Descarregar .srt
            </button>
            <button className={`btn${canShare ? '' : ' btn-primary'}`} onClick={() => downloadBlob(phase.blob, name)}>
              Descarregar MP4
            </button>
            {canShare && (
              <button className="btn btn-primary" onClick={share}>
                <IconShare size={16} /> Partilhar ou guardar
              </button>
            )}
          </>
        }
      >
        <p className="subtle" style={{ margin: 0, fontSize: 13 }}>
          {(phase.blob.size / 1e6).toFixed(1)} MB
        </p>
      </Modal>
    );
  }

  return (
    <Modal
      title="Exportar"
      description={phase.kind === 'error' ? <span style={{ color: 'var(--err)' }}>{phase.message}</span> : 'As legendas ficam gravadas no vídeo, com o som original.'}
      onClose={onClose}
      actions={
        <>
          <button className="btn" onClick={srt}>
            Só legendas (.srt)
          </button>
          <button className="btn btn-primary" onClick={start}>
            Exportar MP4
          </button>
        </>
      }
    >
      <div role="radiogroup" aria-label="Qualidade">
        <Option checked={settings.exportQuality === '1080'} onClick={() => setSettings({ exportQuality: '1080' })} title="1080p" aside={<span className="pill ok">Recomendado</span>}>
          Ideal para Reels, TikTok e Shorts.
        </Option>
        <Option checked={settings.exportQuality === '720'} onClick={() => setSettings({ exportQuality: '720' })} title="720p · rápido">
          Para PCs mais fracos ou para enviar no WhatsApp. Cerca de 2× mais rápido.
        </Option>
        <Option checked={settings.exportQuality === 'original'} onClick={() => setSettings({ exportQuality: 'original' })} title="Resolução original">
          {project.meta.width}×{project.meta.height}
          {bigger ? ' · demora mais' : ''}
        </Option>
      </div>
    </Modal>
  );
}
