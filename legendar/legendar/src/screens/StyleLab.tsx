import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaptionStyle } from '../lib/types';
import { useApp } from '../lib/store/app';
import { uid } from '../lib/store/db';
import { analyseReference, sampleFrames, type AnalysisFrame, type AnalysisResult, type AnalysisStep, type ManualHint } from '../lib/style/analyze';
import { cloudHealth } from '../lib/health';
import { ensureFont } from '../lib/captions/fonts';
import { layoutFixedLines } from '../lib/captions/layout';
import { drawPage, invalidateFontMetrics } from '../lib/captions/render';
import { norm } from '../lib/transcribe/align';
import { StyleControls } from '../components/StyleControls';
import { IconBack, IconCrop, IconInfo, IconUpload, IconWand } from '../components/icons';
import { Group, Steps } from '../components/ui';

type Phase =
  | { kind: 'pick' }
  | { kind: 'loading' }
  | { kind: 'mark'; reason?: string }
  | { kind: 'analyzing'; step: AnalysisStep }
  | { kind: 'result' }
  | { kind: 'error'; message: string };

const STEPS_AUTO = [
  { key: 'vision', label: 'A localizar a legenda' },
  { key: 'colors', label: 'A medir as cores exatas' },
  { key: 'font', label: 'A identificar a fonte' },
  { key: 'motion', label: 'A analisar a animação' },
];
const STEPS_MANUAL = STEPS_AUTO.slice(1);

export function StyleLab() {
  const { go, saveStyle, setDefaultStyle, notify } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ frames: AnalysisFrame[]; duration: number; aspect: number } | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [style, setStyle] = useState<CaptionStyle | null>(null);
  const [name, setName] = useState('');
  const [usedManual, setUsedManual] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const start = async (f: File) => {
    setFile(f);
    setPhase({ kind: 'loading' });
    try {
      const pv = await sampleFrames(f, 6);
      setPreview(pv);
      const { cloud } = await cloudHealth();
      if (cloud) await analyse(f, pv, null);
      else setPhase({ kind: 'mark', reason: 'A análise automática não está configurada no servidor. Marca a legenda num frame e escreve o texto.' });
    } catch (e) {
      setPhase({ kind: 'error', message: (e as Error).message });
    }
  };

  const analyse = async (f: File, pv: { frames: AnalysisFrame[]; duration: number }, manual: ManualHint | null) => {
    setUsedManual(!!manual);
    setPhase({ kind: 'analyzing', step: manual ? 'colors' : 'vision' });
    try {
      const r = await analyseReference(f, pv, manual, (step) => setPhase({ kind: 'analyzing', step }));
      setResult(r);
      setStyle(r.style);
      setName(f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Meu estilo');
      setPhase({ kind: 'result' });
    } catch (e) {
      const err = e as Error & { code?: string };
      if (!manual) setPhase({ kind: 'mark', reason: `${err.message} Podes marcar a legenda à mão.` });
      else setPhase({ kind: 'error', message: err.message });
    }
  };

  const save = async () => {
    if (!style || !result) return;
    const s: CaptionStyle = { ...style, id: uid('s'), name: name.trim() || 'Meu estilo', builtIn: false, createdAt: Date.now(), thumbnail: await smallThumb(result.reference.dataUrl) };
    await saveStyle(s);
    setDefaultStyle(s.id);
    notify('Estilo guardado e escolhido para os próximos vídeos.', 'success');
    go({ name: 'home' });
  };

  return (
    <>
      <header className="topbar">
        <button className="btn btn-ghost btn-sm" onClick={() => go({ name: 'home' })}>
          <IconBack size={16} /> <span className="hide-sm">Início</span>
        </button>
        <strong style={{ fontSize: 15 }}>Copiar estilo</strong>
        <div className="spacer" />
        {phase.kind === 'result' && (
          <button className="btn btn-primary" onClick={save}>
            Guardar estilo
          </button>
        )}
      </header>

      {phase.kind === 'pick' && (
        <main className="page" style={{ maxWidth: 640 }}>
          <div className="hero">
            <h1 style={{ fontSize: 34 }}>Copia o estilo de qualquer vídeo</h1>
            <p>Carrega um vídeo vertical com as legendas de que gostas. Identifico a fonte, as cores, o tamanho, a posição e a animação.</p>
          </div>
          <div
            className="dropzone"
            role="button"
            tabIndex={0}
            onClick={() => input.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && input.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void start(f);
            }}
          >
            <span className="dz-icon">
              <IconUpload size={24} />
            </span>
            <strong>Carregar vídeo de referência</strong>
            <span className="dz-hint">Funciona melhor com 10 s ou mais de legendas visíveis</span>
            <input
              ref={input}
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void start(f);
              }}
            />
          </div>
        </main>
      )}

      {(phase.kind === 'loading' || phase.kind === 'analyzing') && (
        <main className="page" style={{ maxWidth: 460 }}>
          <div className="card" style={{ padding: 24 }}>
            <h3 style={{ fontSize: 18, marginBottom: 14 }}>A analisar o estilo…</h3>
            <Steps steps={[{ key: 'loading', label: 'A ler o vídeo' }, ...(usedManual ? STEPS_MANUAL : STEPS_AUTO)]} current={phase.kind === 'loading' ? 'loading' : phase.step} />
          </div>
        </main>
      )}

      {phase.kind === 'error' && (
        <main className="page" style={{ maxWidth: 520 }}>
          <div className="notice warn">
            <IconInfo size={18} />
            <span>{phase.message}</span>
          </div>
          <div className="row">
            <button className="btn" onClick={() => setPhase({ kind: 'pick' })}>
              Escolher outro vídeo
            </button>
            {preview && (
              <button className="btn" onClick={() => setPhase({ kind: 'mark' })}>
                <IconCrop size={16} /> Marcar à mão
              </button>
            )}
          </div>
        </main>
      )}

      {phase.kind === 'mark' && preview && file && <MarkCaption preview={preview} reason={phase.reason} onSubmit={(hint) => void analyse(file, preview, hint)} />}

      {phase.kind === 'result' && result && style && preview && (
        <div className="lab">
          <div className="compare" style={{ ['--ar' as string]: `${preview.aspect}` }}>
            <figure>
              <div>
                <img src={result.reference.dataUrl} alt="Frame do vídeo de referência" />
              </div>
              <figcaption>Original</figcaption>
            </figure>
            <figure>
              <div>
                <Recreation result={result} style={style} />
              </div>
              <figcaption>A tua cópia</figcaption>
            </figure>
          </div>
          <aside className="panel">
            <div className="panel-body">
              <Group title="Nome">
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome do estilo" />
              </Group>
              {result.notes.map((n) => (
                <div key={n} className="notice">
                  <IconInfo size={16} style={{ flex: 'none', marginTop: 2 }} />
                  <span>{n}</span>
                </div>
              ))}
              <Group
                title="Fonte identificada"
                aside={
                  <button className="btn btn-sm btn-ghost" onClick={() => setPhase({ kind: 'mark' })}>
                    <IconCrop size={14} /> Refazer à mão
                  </button>
                }
              >
                <FontCandidates result={result} style={style} onPick={(family, weight) => setStyle({ ...style, fontFamily: family, fontWeight: weight })} />
              </Group>
              <StyleControls style={style} onChange={(p) => setStyle({ ...style, ...p })} />
              <button className="btn btn-primary btn-lg" style={{ width: '100%', marginTop: 8 }} onClick={save}>
                <IconWand size={16} /> Guardar e usar nos próximos vídeos
              </button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

function FontCandidates({ result, style, onPick }: { result: AnalysisResult; style: CaptionStyle; onPick: (family: string, weight: number) => void }) {
  const sample = (result.reference.lines[0] ?? 'Exemplo').slice(0, 22);
  const top = result.fonts[0]?.score ?? 1;
  useEffect(() => {
    result.fonts.forEach((f) => void ensureFont(f.family, f.weight));
  }, [result.fonts]);
  return (
    <div className="font-cands">
      {result.fonts.map((f) => {
        const on = f.family === style.fontFamily && f.weight === style.fontWeight;
        return (
          <button key={`${f.family}${f.weight}`} className="font-cand" aria-pressed={on} onClick={() => onPick(f.family, f.weight)}>
            <span className="sample" style={{ fontFamily: `"${f.family}"`, fontWeight: f.weight, textTransform: style.uppercase ? 'uppercase' : 'none' }}>
              {sample}
            </span>
            <span className="score">
              {f.family} {f.weight} · {Math.round((f.score / top) * 100)}%
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Desenha o frame de referência, esconde a legenda original (desfocando-a) e põe a nossa por cima. */
function Recreation({ result, style }: { result: AnalysisResult; style: CaptionStyle }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const words = useMemo(() => result.reference.lines, [result]);
  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.src = result.reference.dataUrl;
    const draw = async () => {
      await img.decode().catch(() => undefined);
      await ensureFont(style.fontFamily, style.fontWeight);
      invalidateFontMetrics();
      const c = ref.current;
      if (!alive || !c || !img.width) return;
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const [x0, y0, x1, y1] = result.reference.box;
      const bx = x0 * c.width;
      const by = y0 * c.height;
      const bw = (x1 - x0) * c.width;
      const bh = (y1 - y0) * c.height;
      // Esconde a legenda original: copia o fundo logo acima (ou abaixo) dela, desfoca-o
      // e funde-o com bordas suaves para não se notar o remendo.
      const pad = Math.round(c.height * 0.012);
      const fx = Math.round(c.width * 0.04);
      const fy = pad * 2;
      const pw = Math.round(bw + fx * 2);
      const ph = Math.round(bh + fy * 2);
      const srcY = by - fy - ph >= 0 ? by - fy - ph : Math.min(c.height - ph, by + bh + fy);
      const patch = document.createElement('canvas');
      patch.width = pw;
      patch.height = ph;
      const pc = patch.getContext('2d')!;
      pc.filter = 'blur(8px)';
      pc.drawImage(img, bx - fx - 20, srcY - 20, pw + 40, ph + 40, -20, -20, pw + 40, ph + 40);
      pc.filter = 'none';
      pc.globalCompositeOperation = 'destination-in';
      const gy = pc.createLinearGradient(0, 0, 0, ph);
      gy.addColorStop(0, 'rgba(0,0,0,0)');
      gy.addColorStop(fy / ph, 'rgba(0,0,0,1)');
      gy.addColorStop(1 - fy / ph, 'rgba(0,0,0,1)');
      gy.addColorStop(1, 'rgba(0,0,0,0)');
      pc.fillStyle = gy;
      pc.fillRect(0, 0, pw, ph);
      const gx = pc.createLinearGradient(0, 0, pw, 0);
      gx.addColorStop(0, 'rgba(0,0,0,0)');
      gx.addColorStop(fx / pw, 'rgba(0,0,0,1)');
      gx.addColorStop(1 - fx / pw, 'rgba(0,0,0,1)');
      gx.addColorStop(1, 'rgba(0,0,0,0)');
      pc.fillStyle = gx;
      pc.fillRect(0, 0, pw, ph);
      ctx.drawImage(patch, bx - fx, by - fy);
      ctx.drawImage(patch, bx - fx, by - fy);

      const { layout, words: ws } = layoutFixedLines(words, style, c.width, c.height);
      const hi = result.reference.highlighted ? norm(result.reference.highlighted) : null;
      let idx = ws.findIndex((w) => hi && norm(w.text) === hi);
      if (idx < 0) idx = Math.min(1, ws.length - 1);
      const t = ws[idx].start + 0.29;
      const st = { ...style, pageAnimation: 'none' as const, wordAnimation: 'none' as const };
      drawPage(ctx, layout.pages[0], layout, st, t, c.width, c.height, { pixelScale: 1 });
    };
    void draw();
    return () => {
      alive = false;
    };
  }, [result, style, words]);
  return <canvas ref={ref} />;
}

function MarkCaption({ preview, reason, onSubmit }: { preview: { frames: AnalysisFrame[]; aspect: number }; reason?: string; onSubmit: (h: ManualHint) => void }) {
  const [frame, setFrame] = useState(Math.floor(preview.frames.length / 2));
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const [text, setText] = useState('');
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const pos = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const ok = box && box[2] - box[0] > 0.04 && box[3] - box[1] > 0.015 && lines.length > 0;

  return (
    <div className="lab">
      <div className="compare" style={{ flexDirection: 'column', ['--ar' as string]: `${preview.aspect}` }}>
        <figure style={{ flex: 1, minHeight: 0 }}>
          <div
            ref={area}
            className="marker"
            onPointerDown={(e) => {
              (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
              const p = pos(e);
              drag.current = p;
              setBox([p.x, p.y, p.x, p.y]);
            }}
            onPointerMove={(e) => {
              if (!drag.current) return;
              const p = pos(e);
              const s = drag.current;
              setBox([Math.min(s.x, p.x), Math.min(s.y, p.y), Math.max(s.x, p.x), Math.max(s.y, p.y)]);
            }}
            onPointerUp={() => (drag.current = null)}
          >
            <img src={preview.frames[frame].dataUrl} alt="Frame do vídeo" draggable={false} />
            {box && <span className="sel" style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${(box[2] - box[0]) * 100}%`, height: `${(box[3] - box[1]) * 100}%` }} />}
          </div>
        </figure>
        <div className="frame-picker" role="group" aria-label="Escolher frame">
          {preview.frames.map((f, i) => (
            <button
              key={i}
              aria-pressed={i === frame}
              aria-label={`Frame ${i + 1}`}
              style={{ aspectRatio: String(preview.aspect) }}
              onClick={() => {
                setFrame(i);
                setBox(null);
              }}
            >
              <img src={f.dataUrl} alt="" />
            </button>
          ))}
        </div>
      </div>
      <aside className="panel">
        <div className="panel-body">
          {reason && (
            <div className="notice warn">
              <IconInfo size={16} style={{ flex: 'none', marginTop: 2 }} />
              <span>{reason}</span>
            </div>
          )}
          <Group title="1 · Escolhe um frame com legenda">
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Usa as miniaturas por baixo do vídeo.
            </p>
          </Group>
          <Group title="2 · Desenha uma caixa à volta da legenda">
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              Arrasta sobre o frame, apanhando só o texto.
            </p>
          </Group>
          <Group title="3 · Escreve o texto que aparece">
            <textarea className="input" rows={3} placeholder={'Uma linha por cada linha da legenda\nex.: ISTO MUDA TUDO'} value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto da legenda" />
          </Group>
          <button className="btn btn-primary btn-lg" style={{ width: '100%' }} disabled={!ok} onClick={() => ok && onSubmit({ frameIndex: frame, box: box!, lines })}>
            Analisar estilo
          </button>
        </div>
      </aside>
    </div>
  );
}

async function smallThumb(dataUrl: string): Promise<string> {
  const img = new Image();
  img.src = dataUrl;
  await img.decode();
  const w = 270;
  const h = Math.round((img.height * w) / img.width);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.filter = 'blur(16px) brightness(0.75)';
  ctx.drawImage(img, -10, -10, w + 20, h + 20);
  return c.toDataURL('image/jpeg', 0.7);
}
