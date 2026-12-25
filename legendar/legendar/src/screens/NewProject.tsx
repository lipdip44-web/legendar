import { LANGS } from '../lib/langs';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '../lib/types';
import { useApp } from '../lib/store/app';
import { projectsDb, uid } from '../lib/store/db';
import { isVertical, probeVideo, type ProbeResult } from '../lib/media/probe';
import { transcribe, TranscribeError, cloudHealth, type Engine, type TranscribeProgress } from '../lib/transcribe';
import { useWakeLock } from '../lib/device';
import { Modal, Steps } from '../components/ui';


type Phase = { kind: 'checking' } | { kind: 'confirm'; probe: ProbeResult } | { kind: 'running'; engine: Engine } | { kind: 'error'; message: string; code: string };

/** Fluxo: verificar vídeo → confirmar idioma → transcrever → abrir editor. */
export function NewProjectFlow({ file, onClose, skipConfirm = false }: { file: File; onClose: () => void; skipConfirm?: boolean }) {
  const { settings, setSettings, defaultStyleId, go, refresh } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [progress, setProgress] = useState<TranscribeProgress>({ stage: 'audio' });
  const [cloud, setCloud] = useState<boolean | null>(null);
  const autoRun = useRef(false);
  const probeRef = useRef<ProbeResult | null>(null);
  const cancelled = useRef(false);
  useWakeLock(phase.kind === 'running');

  useEffect(() => {
    cancelled.current = false;
    let alive = true; // cada verificação só conta uma vez (senão criava dois projetos iguais)
    cloudHealth().then((h) => alive && setCloud(h.cloud));
    probeVideo(file)
      .then((probe) => {
        if (!alive) return;
        probeRef.current = probe;
        if (!probe.hasAudio) setPhase({ kind: 'error', message: 'Este vídeo não tem som, por isso não há nada para legendar.', code: 'no_audio' });
        else if (skipConfirm) {
          autoRun.current = true;
          setPhase({ kind: 'confirm', probe });
        }
        else setPhase({ kind: 'confirm', probe });
      })
      .catch((e: Error) => alive && setPhase({ kind: 'error', message: e.message, code: 'probe' }));
    return () => {
      alive = false;
      cancelled.current = true;
    };
  }, [file]);

  const run = useCallback(
    async (engine: Engine) => {
      const probe = probeRef.current;
      if (!probe) return;
      setPhase({ kind: 'running', engine });
      setProgress({ stage: 'audio', progress: 0 });
      try {
        const words = await transcribe(
          file,
          probe.meta.duration,
          { engine, language: settings.language, localModel: settings.localModel },
          (p) => !cancelled.current && setProgress(p),
        );
        if (cancelled.current) return;
        const now = Date.now();
        const project: Project = {
          id: uid('p'),
          name: file.name.replace(/\.[^.]+$/, '') || 'Vídeo',
          createdAt: now,
          updatedAt: now,
          meta: probe.meta,
          words,
          styleId: defaultStyleId,
          language: settings.language,
          thumbnail: probe.thumbnail,
        };
        await projectsDb.add(project, file).catch((e: unknown) => {
          throw (e as Error)?.name === 'QuotaExceededError' ? new Error('Não há espaço neste navegador para guardar o vídeo. Apaga alguns projetos e tenta outra vez.') : e;
        });
        await refresh();
        go({ name: 'editor', projectId: project.id });
      } catch (e) {
        if (cancelled.current) return;
        const err = e as TranscribeError;
        setPhase({ kind: 'error', message: err.message || 'Algo correu mal.', code: err.code ?? 'unknown' });
      }
    },
    [file, settings.language, settings.localModel, defaultStyleId, go, refresh],
  );

  // A língua já foi escolhida no início: avança logo para a transcrição.
  useEffect(() => {
    if (phase.kind !== 'confirm' || !autoRun.current || cloud === null) return;
    autoRun.current = false;
    void run(settings.engine === 'cloud' && cloud === false ? 'local' : settings.engine);
  }, [phase, cloud, run, settings.engine]);

  const close = () => {
    cancelled.current = true;
    onClose();
  };

  if (phase.kind === 'checking') {
    return (
      <Modal title="A preparar o vídeo…" onClose={close}>
        <Steps steps={[{ key: 'probe', label: 'A ler o ficheiro' }]} current="probe" />
      </Modal>
    );
  }

  if (phase.kind === 'error') {
    const canLocal = ['no_cloud', 'rate_limited', 'network', 'upstream', 'bad_key', 'http'].includes(phase.code) && !!probeRef.current;
    const canCloud = phase.code === 'local' && cloud;
    return (
      <Modal
        title="Não foi possível legendar"
        description={phase.message}
        onClose={close}
        actions={
          <>
            <button className="btn" onClick={close}>
              Fechar
            </button>
            {canLocal && (
              <button className="btn btn-primary" onClick={() => run('local')}>
                Usar motor local
              </button>
            )}
            {canCloud && (
              <button className="btn btn-primary" onClick={() => run('cloud')}>
                Tentar na nuvem
              </button>
            )}
          </>
        }
      />
    );
  }

  if (phase.kind === 'confirm' && autoRun.current) {
    return <Modal title="A preparar o vídeo…" description={<span className="spinner" />} onClose={close} />;
  }
  if (phase.kind === 'confirm') {
    const { probe } = phase;
    const engine: Engine = settings.engine === 'cloud' && cloud === false ? 'local' : settings.engine;
    return (
      <Modal
        title="Em que língua se fala no vídeo?"
        description={
          <>
            {Math.round(probe.meta.duration)} s · {probe.meta.width}×{probe.meta.height}
            {!isVertical(probe.meta) && (
              <div className="notice warn" style={{ marginTop: 12 }}>
                Este vídeo não é vertical. Vai funcionar, mas o site está afinado para 9:16.
              </div>
            )}
          </>
        }
        onClose={close}
        actions={
          <>
            <button className="btn" onClick={close}>
              Cancelar
            </button>
            <button className="btn btn-primary" onClick={() => run(engine)} disabled={cloud === null && settings.engine === 'cloud'}>
              Criar legendas
            </button>
          </>
        }
      >
        <div className="seg-ctl" role="radiogroup" aria-label="Língua" style={{ flexWrap: 'wrap' }}>
          {LANGS.map((l) => (
            <button key={l.value} type="button" aria-pressed={settings.language === l.value} onClick={() => setSettings({ language: l.value })}>
              {l.label}
            </button>
          ))}
        </div>
        <p className="subtle" style={{ fontSize: 13, margin: '14px 0 0' }}>
          {engine === 'cloud'
            ? 'Transcrição com Whisper Large v3 (grátis). O áudio é enviado para transcrever e não é guardado.'
            : `Transcrição no teu aparelho (privado). ${settings.localModel === 'small' ? 'A primeira vez descarrega ~590 MB.' : 'A primeira vez descarrega ~200 MB.'}`}
        </p>
      </Modal>
    );
  }

  // running
  const local = phase.engine === 'local';
  const steps = local
    ? [
        { key: 'audio', label: 'A extrair o áudio' },
        { key: 'model', label: 'A preparar o modelo' },
        { key: 'transcribing', label: 'A transcrever (no teu aparelho)' },
        { key: 'emphasis', label: 'A escolher as palavras-chave' },
      ]
    : [
        { key: 'audio', label: 'A extrair o áudio' },
        { key: 'upload', label: 'A transcrever palavra a palavra' },
        { key: 'emphasis', label: 'A escolher as palavras-chave' },
      ];
  const detail = progress.detail ?? (progress.progress !== undefined && progress.stage !== 'upload' ? `${Math.round(progress.progress * 100)}%` : undefined);
  const idx = steps.findIndex((s) => s.key === progress.stage);
  const overall = Math.max(0.03, (idx + (progress.progress ?? 0.5)) / steps.length);
  return (
    <Modal title="A criar as legendas…" description="Podes deixar esta janela aberta; demora poucos segundos por minuto de vídeo." onClose={close}>
      <Steps steps={steps} current={progress.stage} detail={detail} />
      <div className="bar">
        <div style={{ width: `${Math.round(overall * 100)}%` }} />
      </div>
    </Modal>
  );
}
