import { useEffect, useMemo, useRef, useState } from 'react';
import type { CaptionStyle } from '../lib/types';
import { useApp } from '../lib/store/app';
import { uid } from '../lib/store/db';
import { analyseReference, sampleFrames, type AnalysisFrame, type AnalysisResult, type AnalysisStep, type ManualHint } from '../lib/style/analyze';
import type { FontCandidate } from '../lib/style/fontMatch';
import { cloudHealth } from '../lib/health';
import { transcribe } from '../lib/transcribe';
import { warmOcr } from '../lib/style/ocr';
import { warmPpOcr } from '../lib/style/ppocr';
import { projectsDb } from '../lib/store/db';
import type { TimedWord } from '../lib/style/detect';
import { ensureAllFonts, ensureFont, ensureStyleFonts } from '../lib/captions/fonts';
import { layoutFixedLines } from '../lib/captions/layout';
import { drawPage } from '../lib/captions/render';
import { norm } from '../lib/transcribe/align';
import { StyleControls } from '../components/StyleControls';
import { IconBack, IconCrop, IconInfo, IconUpload, IconWand } from '../components/icons';
import { Group, Steps } from '../components/ui';
import { useBack, useWakeLock } from '../lib/device';

type Phase = { kind: 'pick' } | { kind: 'loading' } | { kind: 'mark'; reason?: string } | { kind: 'analyzing'; step: AnalysisStep } | { kind: 'result' } | { kind: 'error'; message: string };

const STEPS_AUTO = [
  { key: 'detect', label: 'A localizar e ler as legendas' },
  { key: 'ai', label: 'A IA está a ver o vídeo' },
  { key: 'vision', label: 'A pedir pistas de estilo à IA' },
  { key: 'colors', label: 'A medir as cores exatas' },
  { key: 'font', label: 'A identificar as fontes (pode demorar)' },
  { key: 'glyphs', label: 'A criar a fonte a partir do vídeo' },
  { key: 'motion', label: 'A analisar a animação' },
];

const ANIM_LABEL: Record<string, string> = { none: 'Corte', pop: 'Pop', bounce: 'Salto', slide: 'Subir', fade: 'Fade', reveal: 'Uma a uma', rise: 'Subir' };

export function StyleLab({ returnTo }: { returnTo?: string } = {}) {
  const { go, saveStyle, setDefaultStyle, notify } = useApp();
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ frames: AnalysisFrame[]; duration: number; aspect: number } | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [style, setStyle] = useState<CaptionStyle | null>(null);
  const [name, setName] = useState('');
  const [drag, setDrag] = useState(false);
  const [side, setSide] = useState<'result' | 'adjust'>('result'); // telemóvel: o que se vê por baixo da comparação
  const leave = () => go(returnTo ? { name: 'editor', projectId: returnTo } : { name: 'home' });
  useBack(leave);
  useWakeLock(phase.kind === 'analyzing' || phase.kind === 'loading');
  const input = useRef<HTMLInputElement>(null);

  const transcriptRef = useRef<Promise<TimedWord[] | null> | null>(null);
  const cloudRef = useRef(false);
  const [progress, setProgress] = useState<{ msg: string; frac?: number } | null>(null);
  const t0 = useRef(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (phase.kind !== 'analyzing' && phase.kind !== 'loading') return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [phase.kind]);

  // Prepara já as fontes e o OCR em segundo plano (a análise fica mais rápida).
  useEffect(() => {
    void ensureAllFonts();
    warmOcr();
    warmPpOcr();
  }, []);

  const start = async (f: File) => {
    setFile(f);
    setPhase({ kind: 'loading' });
    try {
      const pv = await sampleFrames(f, 24);
      setPreview(pv);
      const { cloud } = await cloudHealth();
      cloudRef.current = cloud;
      // A transcrição do áudio corrige o texto lido nas legendas (o que se diz é o que está escrito).
      transcriptRef.current = cloud
        ? transcribe(f, pv.duration, { engine: 'cloud', language: 'auto', localModel: 'base', emphasis: false }, () => undefined)
            .then((ws) => ws.map((w) => ({ text: w.text, start: w.start, end: w.end })))
            .catch(() => null)
        : Promise.resolve(null);
      await analyse(f, pv, null);
    } catch (e) {
      setPhase({ kind: 'error', message: (e as Error).message });
    }
  };

  const analyse = async (f: File, pv: { frames: AnalysisFrame[]; duration: number }, manual: ManualHint | null) => {
    setPhase({ kind: 'analyzing', step: 'detect' });
    setProgress(null);
    t0.current = Date.now();
    try {
      const r = await analyseReference(f, pv, manual, (step) => setPhase({ kind: 'analyzing', step }), {
        // Sem IA de visão: tudo é medido nos píxeis (a IA inventava cores, tamanhos e fontes).
        // O áudio (transcrição) continua a ajudar a ler o texto.
        cloud: false,
        gemini: false,
        deep: true,
        fontName: f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim(),
        transcript: transcriptRef.current ?? undefined,
        onProgress: (msg, frac) => setProgress({ msg, frac }),
      });
      setResult(r);
      setStyle(r.style);
      if (import.meta.env.DEV) (window as unknown as { __lab: unknown }).__lab = r;
      setName(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 40) || 'Meu estilo');
      setPhase({ kind: 'result' });
    } catch (e) {
      const err = e as Error;
      if (!manual) setPhase({ kind: 'mark', reason: `${err.message}` });
      else setPhase({ kind: 'error', message: err.message });
    }
  };

  const save = async () => {
    if (!style || !result) return;
    const s: CaptionStyle = { ...style, id: uid('s'), name: name.trim() || 'Meu estilo', builtIn: false, createdAt: Date.now(), thumbnail: await smallThumb(result.reference.dataUrl) };
    await saveStyle(s);
    setDefaultStyle(s.id);
    if (returnTo) {
      // Veio de um projeto: aplica o estilo novo a esse vídeo e volta ao editor.
      const p = await projectsDb.get(returnTo).catch(() => undefined);
      if (p) {
        await projectsDb.put({ ...p, styleId: s.id, styleOverrides: {}, updatedAt: Date.now() });
        notify('Estilo guardado e aplicado a este vídeo.', 'success');
        go({ name: 'editor', projectId: returnTo });
        return;
      }
    }
    notify('Estilo guardado e escolhido para os próximos vídeos.', 'success');
    go({ name: 'home' });
  };

  return (
    <>
      <header className="topbar">
        <div className="left">
          <button className="btn btn-ghost btn-sm" onClick={leave} aria-label={returnTo ? 'Voltar ao vídeo' : 'Início'}>
            <IconBack size={15} /> <span className="hide-sm">{returnTo ? 'Voltar ao vídeo' : 'Início'}</span>
          </button>
        </div>
        <span className="title">Copiar estilo<span className="hide-sm"> de legendas</span></span>
        <div className="right">
          {phase.kind === 'result' && (
            <button className="btn btn-primary" onClick={save}>
              {returnTo ? 'Guardar e aplicar' : 'Guardar estilo'}
            </button>
          )}
        </div>
      </header>

      {phase.kind === 'pick' && (
        <div className="lab single">
          <div className="panel lab-intro">
            <div className="card">
              <h1>Copia o estilo de qualquer vídeo</h1>
              <p>Carrega um vídeo vertical com as legendas de que gostas. O Legendar identifica as fontes (mesmo as raras), as palavras-chave, as cores, o tamanho, a posição e a animação. Uma análise completa pode levar alguns minutos.</p>
              <div
                className={`dropzone${drag ? ' drag' : ''}`}
                role="button"
                tabIndex={0}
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
                  const f = e.dataTransfer.files?.[0];
                  if (f) void start(f);
                }}
              >
                <span className="dz-icon">
                  <IconUpload size={24} />
                </span>
                <span>
                  <strong>Carregar vídeo de referência</strong>
                  <span className="dz-hint">Funciona melhor com 10 s ou mais de legendas visíveis</span>
                </span>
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
              <div className="feature-list">
                <div>
                  <b>+2200 fontes</b>Google Fonts, fontes livres, Fontshare e as do teu aparelho; se não existir, cria a fonte a partir do vídeo
                </div>
                <div>
                  <b>Medições exatas</b>cores, tamanho, posição e palavras-chave ao píxel
                </div>
                <div>
                  <b>Animação</b>medida fotograma a fotograma: pop, fade, palavra a palavra…
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {(phase.kind === 'loading' || phase.kind === 'analyzing') && (
        <div className="lab single">
          <div className="panel lab-intro">
            <div className="card" style={{ width: 'min(100%, 420px)', textAlign: 'left' }}>
              <h3 style={{ fontSize: 16, marginBottom: 6 }}>A analisar o estilo…</h3>
              <p className="subtle" style={{ fontSize: 12.5, margin: '0 0 14px' }}>
                Para ficar igual, comparo letra a letra com centenas de fontes. Pode levar alguns minutos — o estilo fica guardado no teu navegador.
              </p>
              <Steps
                steps={[
                  { key: 'loading', label: 'A ler o vídeo' },
                  ...STEPS_AUTO.filter((x) => x.key !== 'ai' && x.key !== 'vision' && x.key !== 'glyphs'),
                ]}
                current={phase.kind === 'loading' ? 'loading' : phase.step === 'glyphs' ? 'font' : phase.step}
              />
              {phase.kind === 'analyzing' && (
                <TotalProgress step={phase.step} frac={progress?.frac} start={t0.current} now={now} />
              )}
              {phase.kind === 'analyzing' && progress && (
                <div className="lab-progress">
                  <span>{progress.msg}</span>
                  {progress.frac !== undefined && (
                    <div className="bar">
                      <i style={{ width: `${Math.round(Math.min(1, progress.frac) * 100)}%` }} />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {phase.kind === 'error' && (
        <div className="lab single">
          <div className="panel lab-intro">
            <div className="card" style={{ width: 'min(100%, 480px)', textAlign: 'left' }}>
              <div className="notice warn">
                <IconInfo size={16} style={{ flex: 'none', marginTop: 1 }} />
                <span>{phase.message}</span>
              </div>
              <div className="row">
                <button className="btn" onClick={() => setPhase({ kind: 'pick' })}>
                  Escolher outro vídeo
                </button>
                {preview && (
                  <button className="btn" onClick={() => setPhase({ kind: 'mark' })}>
                    <IconCrop size={15} /> Marcar à mão
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {phase.kind === 'mark' && preview && file && <MarkCaption preview={preview} reason={phase.reason} onSubmit={(hint) => void analyse(file, preview, hint)} onCancel={() => setPhase(result ? { kind: 'result' } : { kind: 'pick' })} />}

      {phase.kind === 'result' && result && style && preview && (
        <div className={`lab res show-${side}`}>
          <div className="mobile-tabs" role="tablist">
            <button role="tab" aria-selected={side === 'result'} onClick={() => setSide('result')}>
              Resultado
            </button>
            <button role="tab" aria-selected={side === 'adjust'} onClick={() => setSide('adjust')}>
              Ajustar
            </button>
          </div>
          <section className="panel l-result">
            <div className="panel-head">
              <h3>Resultado</h3>
              <button className="btn btn-sm btn-ghost" onClick={() => setPhase({ kind: 'mark' })}>
                <IconCrop size={14} /> Refazer à mão
              </button>
            </div>
            <div className="panel-body">
              <Group title="Nome do estilo">
                <input className="input" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome do estilo" />
              </Group>
              {result.notes.map((n) => (
                <div key={n} className="notice">
                  <IconInfo size={15} style={{ flex: 'none', marginTop: 1 }} />
                  <span>{n}</span>
                </div>
              ))}
              <Group title="O que foi detetado">
                <div className="check-list">
                  <div>
                    <span>Fonte do texto</span>
                    <b>
                      {style.fontFamily} {style.fontWeight}
                    </b>
                  </div>
                  <div>
                    <span>Palavras-chave</span>
                    <b>{style.emphasisMode !== 'none' ? `${style.emphasisFontFamily}${style.emphasisItalic ? ' itálico' : ''} · ${style.emphasisScale.toFixed(2)}×` : 'Não'}</b>
                  </div>
                  <div>
                    <span>Alinhamento</span>
                    <b>{style.textAlign === 'left' ? 'Esquerda' : 'Centro'}</b>
                  </div>
                  <div>
                    <span>Animação</span>
                    <b>{style.wordAnimation !== 'none' ? `Palavras: ${ANIM_LABEL[style.wordAnimation]}` : `Bloco: ${ANIM_LABEL[style.pageAnimation]}`}</b>
                  </div>
                  <div>
                    <span>Blocos</span>
                    <b>
                      até {style.maxWords} palavras · {style.maxLines} {style.maxLines > 1 ? 'linhas' : 'linha'}
                    </b>
                  </div>
                </div>
              </Group>
              <Group title="Fonte do texto" aside={<span className="hint">escolhe outra</span>}>
                <FontCandidates fonts={result.fonts} sample={sampleText(result, false)} style={style} which="main" onPick={(f) => setStyle({ ...style, fontFamily: f.family, fontWeight: f.weight, italic: f.italic, letterSpacing: f.letterSpacing })} />
              </Group>
              {result.emphasisFonts.length > 0 && (
                <Group title="Fonte das palavras-chave" aside={<span className="hint">escolhe outra</span>}>
                  <FontCandidates
                    fonts={result.emphasisFonts}
                    sample={sampleText(result, true)}
                    style={style}
                    which="emphasis"
                    onPick={(f) => setStyle({ ...style, emphasisMode: 'auto', emphasisFontFamily: f.family, emphasisFontWeight: f.weight, emphasisItalic: f.italic, emphasisLetterSpacing: f.letterSpacing })}
                  />
                </Group>
              )}
            </div>
          </section>

          <section className="panel l-compare">
            <div className="panel-head">
              <h3>Comparação</h3>
              <span className="subtle" style={{ fontSize: 12 }}>
                Ajusta até ficarem iguais
              </span>
            </div>
            <div className="compare" style={{ ['--ar' as string]: `${preview.aspect}` }}>
              <figure>
                <div className="frame">
                  <img src={result.reference.dataUrl} alt="Frame do vídeo de referência" />
                </div>
                <figcaption>Original</figcaption>
              </figure>
              <figure>
                <div className="frame">
                  <Recreation result={result} style={style} />
                </div>
                <figcaption>A tua cópia</figcaption>
              </figure>
            </div>
          </section>

          <section className="panel l-adjust">
            <div className="panel-head">
              <h3 className="accent">Detalhes</h3>
            </div>
            <div className="panel-body">
              <StyleControls style={style} onChange={(p) => setStyle({ ...style, ...p })} />
              <button className="btn btn-primary btn-lg btn-block pc-only" style={{ marginTop: 8 }} onClick={save}>
                <IconWand size={15} /> Guardar e usar nos próximos vídeos
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

// Peso aproximado de cada etapa no tempo total (a identificação das fontes é a mais longa).
const STEP_SPAN: Record<string, [number, number]> = {
  detect: [0, 0.12],
  ai: [0.12, 0.3],
  vision: [0.12, 0.3],
  colors: [0.3, 0.33],
  font: [0.33, 0.85],
  glyphs: [0.85, 0.92],
  motion: [0.92, 0.99],
  done: [1, 1],
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Barra total + tempo decorrido + estimativa do que falta. */
function TotalProgress({ step, frac, start, now }: { step: string; frac?: number; start: number; now: number }) {
  const [a, b] = STEP_SPAN[step] ?? [0, 0.1];
  const inStep = step === 'font' && frac !== undefined ? Math.min(1, frac) * 0.5 : 0.3;
  // Só anda para a frente (as sub-etapas recomeçam a contagem, a barra não).
  const best = useRef({ start: 0, v: 0 });
  if (best.current.start !== start) best.current = { start, v: 0 };
  best.current.v = Math.max(best.current.v, Math.min(0.99, a + (b - a) * inStep));
  const total = best.current.v;
  const elapsed = now - start;
  // Estimativa: pelo ritmo até agora (só depois de alguns segundos, para não dar números loucos).
  const left = elapsed > 8000 && total > 0.08 ? (elapsed / total) * (1 - total) : null;
  return (
    <div className="lab-total">
      <div className="bar">
        <i style={{ width: `${Math.round(total * 100)}%` }} />
      </div>
      <div className="lab-time">
        <span>{Math.round(total * 100)}% · {mmss(elapsed)}</span>
        <span>{left !== null ? `faltam cerca de ${left < 60000 ? `${Math.max(5, Math.round(left / 5000) * 5)} s` : `${Math.round(left / 60000)} min`}` : 'normalmente 1 a 3 minutos'}</span>
      </div>
    </div>
  );
}

function sampleText(result: AnalysisResult, emphasis: boolean): string {
  // Junta palavras de todos os frames analisados (mais letras → comparação mais fácil a olho).
  const words = result.glyphSource.length ? result.glyphSource.map((g) => (g.emph ? `*${g.text}*` : g.text)) : result.reference.lines.join(' ').split(/\s+/);
  const pick = [...new Set(words.filter((w) => w.includes('*') === emphasis).map((w) => w.replace(/\*/g, '')))];
  const text = pick.join(' ') || words.join(' ').replace(/\*/g, '');
  return text.length > 26 ? text.slice(0, 26).replace(/\s+\S*$/, '') : text;
}

function FontCandidates({ fonts, sample, style, which, onPick }: { fonts: FontCandidate[]; sample: string; style: CaptionStyle; which: 'main' | 'emphasis'; onPick: (f: FontCandidate) => void }) {
  useEffect(() => {
    fonts.forEach((f) => void ensureFont(f.family, f.weight, f.italic));
  }, [fonts]);
  return (
    <div className="font-cands">
      {fonts.map((f) => {
        const on = which === 'main' ? f.family === style.fontFamily && f.weight === style.fontWeight && f.italic === style.italic : style.emphasisMode !== 'none' && f.family === style.emphasisFontFamily && f.weight === style.emphasisFontWeight && f.italic === style.emphasisItalic;
        return (
          <button key={`${f.family}${f.weight}${f.italic}`} className="font-cand" aria-pressed={on} onClick={() => onPick(f)}>
            <span className="sample" style={{ fontFamily: `"${f.family}"`, fontWeight: f.weight, fontStyle: f.italic ? 'italic' : 'normal', letterSpacing: `${f.letterSpacing}em`, textTransform: style.uppercase ? 'uppercase' : 'none' }}>
              {sample}
            </span>
            <span className="score">
              {f.family} {f.weight}
              {f.italic ? ' it.' : ''} · {Math.round(Math.min(1, f.score) * 100)}% igual
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Desenha o frame de referência, esconde a legenda original e põe a nossa por cima. */
function Recreation({ result, style }: { result: AnalysisResult; style: CaptionStyle }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const lines = useMemo(() => result.reference.lines, [result]);
  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.src = result.reference.dataUrl;
    const draw = async () => {
      await img.decode().catch(() => undefined);
      await ensureStyleFonts(style);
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
      // Esconde a legenda original: cada coluna é preenchida com uma transição entre a cor
      // logo acima e logo abaixo da legenda, depois desfocada e fundida com bordas suaves.
      const pad = Math.round(c.height * 0.012);
      const X0 = Math.max(0, Math.floor(bx - pad * 2));
      const X1 = Math.min(c.width, Math.ceil(bx + bw + pad * 2));
      const Y0 = Math.max(4, Math.floor(by - pad));
      const Y1 = Math.min(c.height - 5, Math.ceil(by + bh + pad));
      const pw = X1 - X0;
      const ph = Y1 - Y0;
      if (pw > 4 && ph > 4) {
        const src = ctx.getImageData(0, 0, c.width, c.height).data;
        const fill = new ImageData(pw, ph);
        const sample = (x: number, y0: number, y1: number) => {
          let r = 0;
          let g = 0;
          let b = 0;
          let n = 0;
          for (let y = y0; y < y1; y++) {
            for (let dx = -10; dx <= 10; dx += 2) {
              const xx = Math.min(c.width - 1, Math.max(0, x + dx));
              const i = (y * c.width + xx) * 4;
              r += src[i];
              g += src[i + 1];
              b += src[i + 2];
              n++;
            }
          }
          return [r / n, g / n, b / n];
        };
        for (let x = 0; x < pw; x++) {
          const top = sample(X0 + x, Math.max(0, Y0 - 4), Y0);
          const bot = sample(X0 + x, Y1, Math.min(c.height, Y1 + 4));
          for (let y = 0; y < ph; y++) {
            const k = y / (ph - 1);
            const i = (y * pw + x) * 4;
            fill.data[i] = top[0] + (bot[0] - top[0]) * k;
            fill.data[i + 1] = top[1] + (bot[1] - top[1]) * k;
            fill.data[i + 2] = top[2] + (bot[2] - top[2]) * k;
            fill.data[i + 3] = 255;
          }
        }
        const patch = document.createElement('canvas');
        patch.width = pw;
        patch.height = ph;
        const pc = patch.getContext('2d')!;
        pc.putImageData(fill, 0, 0);
        const soft = document.createElement('canvas');
        soft.width = pw;
        soft.height = ph;
        const sc = soft.getContext('2d')!;
        sc.filter = 'blur(12px)';
        sc.drawImage(patch, 0, 0);
        sc.filter = 'none';
        sc.globalCompositeOperation = 'destination-in';
        const fx = Math.min(pad * 2, pw / 4);
        const gx = sc.createLinearGradient(0, 0, pw, 0);
        gx.addColorStop(0, 'rgba(0,0,0,0)');
        gx.addColorStop(fx / pw, 'rgba(0,0,0,1)');
        gx.addColorStop(1 - fx / pw, 'rgba(0,0,0,1)');
        gx.addColorStop(1, 'rgba(0,0,0,0)');
        sc.fillStyle = gx;
        sc.fillRect(0, 0, pw, ph);
        ctx.drawImage(soft, X0, Y0);
      }

      // Palavras-chave marcadas com *asteriscos* pela análise.
      const marked = style.emphasisMode === 'none' ? lines.map((l) => l.replace(/\*/g, '')) : lines;
      const { layout, words: ws } = layoutFixedLines(marked, style, c.width, c.height);
      const hi = result.reference.highlighted ? norm(result.reference.highlighted) : null;
      let idx = ws.findIndex((w) => hi && norm(w.text) === hi);
      if (idx < 0) idx = Math.min(1, ws.length - 1);
      const t = style.highlightMode === 'none' ? ws[ws.length - 1].start + 1 : ws[idx].start + 0.29;
      drawPage(ctx, layout.pages[0], layout, { ...style, pageAnimation: 'none', wordAnimation: 'none' }, t, c.width, c.height, { pixelScale: 1 });
    };
    void draw();
    return () => {
      alive = false;
    };
  }, [result, style, lines]);
  return <canvas ref={ref} />;
}

function MarkCaption({ preview, reason, onSubmit, onCancel }: { preview: { frames: AnalysisFrame[]; aspect: number }; reason?: string; onSubmit: (h: ManualHint) => void; onCancel: () => void }) {
  const [frame, setFrame] = useState(Math.floor(preview.frames.length / 2));
  const [box, setBox] = useState<[number, number, number, number] | null>(null);
  const [text, setText] = useState('');
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);

  const pos = (e: React.PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) };
  };
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const ok = box && box[2] - box[0] > 0.04 && box[3] - box[1] > 0.015;

  return (
    <div className="lab mark">
      <section className="panel">
        <div className="panel-head">
          <h3>Marca a legenda</h3>
          <span className="subtle" style={{ fontSize: 12 }}>
            Escolhe um frame e desenha uma caixa à volta do texto
          </span>
        </div>
        <div className="compare" style={{ ['--ar' as string]: `${preview.aspect}` }}>
          <figure>
            <div
              ref={area}
              className="frame marker"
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
        </div>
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
      </section>
      <section className="panel">
        <div className="panel-head">
          <h3 className="accent">Passos</h3>
        </div>
        <div className="panel-body">
          {reason && (
            <div className="notice warn">
              <IconInfo size={15} style={{ flex: 'none', marginTop: 1 }} />
              <span>{reason}</span>
            </div>
          )}
          <div className="pc-only">
          <Group title="1 · Escolhe um frame com a legenda completa">
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Usa as miniaturas por baixo do vídeo.
            </p>
          </Group>
          <Group title="2 · Desenha uma caixa à volta da legenda">
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Não precisa de ser exata: basta apanhar a zona onde aparece o texto.
            </p>
          </Group>
          </div>
          <Group title="Texto (opcional)" aside={<span className="hint">é lido sozinho</span>}>
            <textarea className="input" rows={2} placeholder={'Deixa vazio: o texto é lido automaticamente.'} value={text} onChange={(e) => setText(e.target.value)} aria-label="Texto da legenda (opcional)" />
          </Group>
          <button className="btn btn-primary btn-lg btn-block" disabled={!ok} onClick={() => ok && onSubmit({ frameIndex: frame, box: box!, lines: lines.length ? lines : undefined })}>
            Analisar estilo
          </button>
          <button className="btn btn-ghost btn-block" style={{ marginTop: 6 }} onClick={onCancel}>
            Cancelar
          </button>
        </div>
      </section>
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
