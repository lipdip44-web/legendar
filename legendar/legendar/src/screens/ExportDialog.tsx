import { downloadOriginals } from '../lib/projects';
import { useEffect, useRef, useState } from 'react';
import type { CaptionStyle, Project } from '../lib/types';
import { useApp } from '../lib/store/app';
import { exportVideo, type ExportJob } from '../lib/media/export';
import { downloadBlob, toSrt } from '../lib/captions/srt';
import { Modal, Option } from '../components/ui';

type Phase = { kind: 'idle' } | { kind: 'running'; p: number; startedAt: number } | { kind: 'done'; blob: Blob } | { kind: 'error'; message: string };

export function ExportDialog({ file, project, style, onClose }: { file: Blob; project: Project; style: CaptionStyle; onClose: () => void }) {
  const { settings, setSettings } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const job = useRef<ExportJob | null>(null);
  const base = project.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'video';
  const bigger = Math.min(project.meta.width, project.meta.height) > 1080;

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
        downloadBlob(blob, `${base} legendado.mp4`);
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
        description="Mantém este separador aberto. O vídeo é criado no teu computador."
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
    return (
      <Modal
        title="Vídeo pronto"
        description="O download começou. Se não começou, usa o botão abaixo."
        onClose={onClose}
        actions={
          <>
            <button className="btn" onClick={srt}>
              Descarregar .srt
            </button>
            <button className="btn btn-primary" onClick={() => downloadBlob(phase.blob, `${base} legendado.mp4`)}>
              Descarregar MP4
            </button>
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
          <button className="btn" onClick={() => void downloadOriginals([project])} title="O ficheiro que enviaste, sem legendas e com a mesma qualidade">
            Original sem legendas
          </button>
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
