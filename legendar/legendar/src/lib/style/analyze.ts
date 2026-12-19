import { CanvasSink } from 'mediabunny';
import { FONT_CATALOG, findFont, type FontCategory } from '../captions/fontCatalog';
import { normalizeStyle } from '../captions/presets';
import type { CaptionStyle } from '../types';
import { canvasToDataUrl, MediaError, openInput } from '../media/probe';
import { colorDist, hexToRgb, kmeans, luminance, refineColor, rgbToHex, saturation, snapColor, type RGB } from './colors';
import { detectCaptions, thinTextMask, type DetectedCaption, type DetectResult, type TimedWord } from './detect';
import { matchFont, splitWords, type FontCandidate, type MatchTarget } from './fontMatch';
import { analyseMotion } from './motion';
import { clampBox, colorMask, components, denoise, dilate, maskBounds, maskOf, padBox, rowRuns, samplePixels, toImg, unionOf, type Box, type Img } from './raster';

/** Resposta do modelo de visão (ver api/vision.ts). Todos os campos são opcionais por segurança. */
export interface VisionAnalysis {
  found?: boolean;
  frames?: { hasCaption?: boolean; box?: number[]; lines?: string[]; highlightedWord?: string | null }[];
  fontCategory?: FontCategory;
  fontGuesses?: string[];
  fontWeight?: number;
  uppercase?: boolean;
  italic?: boolean;
  textColor?: string;
  stroke?: { present?: boolean; color?: string; thickness?: 'thin' | 'medium' | 'thick' };
  shadow?: { present?: boolean; color?: string; soft?: boolean };
  highlight?: { type?: 'none' | 'color' | 'box' | 'scale'; color?: string; textColorOnBox?: string };
  lineBackground?: { present?: boolean; color?: string; opacity?: number };
  emphasis?: { present?: boolean; fontCategory?: FontCategory; fontGuesses?: string[]; italic?: boolean; weight?: number; sizeRatio?: number; color?: string };
  align?: 'left' | 'center';
  partialWords?: boolean;
  maxWordsVisible?: number;
  maxLines?: number;
  punctuation?: boolean;
}

export interface ManualHint {
  /** Índice do frame (dos frames de pré-visualização) onde o utilizador marcou a legenda */
  frameIndex: number;
  /** Caixa normalizada 0..1 */
  box: [number, number, number, number];
  /** Texto que aparece, linha a linha (opcional: se faltar, é lido por OCR) */
  lines?: string[];
}

export interface AnalysisFrame {
  t: number;
  dataUrl: string;
}

export interface AnalysisResult {
  style: CaptionStyle;
  fonts: FontCandidate[];
  emphasisFonts: FontCandidate[];
  /** Frame de referência com a legenda, para comparação lado a lado */
  reference: { dataUrl: string; lines: string[]; highlighted: string | null; box: [number, number, number, number] };
  notes: string[];
  usedVision: boolean;
}

export type AnalysisStep = 'frames' | 'vision' | 'detect' | 'colors' | 'font' | 'motion' | 'done';

const ANALYSIS_W = 720;

export async function sampleFrames(file: Blob, count = 6): Promise<{ frames: AnalysisFrame[]; duration: number; aspect: number }> {
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new MediaError('Este ficheiro não tem vídeo.');
    if (!(await track.canDecode())) throw new MediaError('O navegador não consegue ler este vídeo. Usa um MP4 (H.264).');
    const duration = await input.computeDuration();
    const dw = await track.getDisplayWidth();
    const dh = await track.getDisplayHeight();
    const first = await track.getFirstTimestamp();
    const sink = new CanvasSink(track, { width: ANALYSIS_W });
    const times = Array.from({ length: count }, (_, i) => first + duration * (0.12 + (0.76 * i) / Math.max(1, count - 1)));
    const frames: AnalysisFrame[] = [];
    for await (const c of sink.canvasesAtTimestamps(times)) {
      if (c) frames.push({ t: c.timestamp, dataUrl: await canvasToDataUrl(c.canvas, 0.86) });
    }
    return { frames, duration, aspect: dw / dh };
  } finally {
    input.dispose();
  }
}

async function loadImg(dataUrl: string): Promise<Img> {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const img = toImg(bmp, bmp.width, bmp.height);
  bmp.close();
  return img;
}

async function callVision(images: string[], frames: number): Promise<VisionAnalysis> {
  const res = await fetch('/api/vision', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ images, frames, fonts: FONT_CATALOG.map((f) => f.family) }),
  });
  const body = (await res.json().catch(() => ({}))) as { analysis?: VisionAnalysis; error?: { message: string; code: string } };
  if (!res.ok || !body.analysis) {
    const err = new Error(body.error?.message ?? `Erro ${res.status} na análise`) as Error & { code?: string };
    err.code = body.error?.code;
    throw err;
  }
  return body.analysis;
}

function normBox(b: number[] | undefined): [number, number, number, number] | null {
  if (!b || b.length !== 4 || b.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return null;
  let [x0, y0, x1, y1] = b;
  // Alguns modelos devolvem píxeis ou 0..1000 em vez de 0..1.
  const mx = Math.max(x0, y0, x1, y1);
  if (mx > 1.5) {
    const d = mx > 100 ? 1000 : 100;
    [x0, y0, x1, y1] = [x0 / d, y0 / d, x1 / d, y1 / d];
  }
  if (x1 < x0) [x0, x1] = [x1, x0];
  if (y1 < y0) [y0, y1] = [y1, y0];
  if (x1 - x0 < 0.02 || y1 - y0 < 0.01) return null;
  return [Math.max(0, x0), Math.max(0, y0), Math.min(1, x1), Math.min(1, y1)];
}

interface CaptionObs {
  frameIdx: number;
  img: Img;
  box: Box; // em píxeis, com margem
  lines: string[];
  highlighted: string | null;
  /** dados da deteção local (palavras já separadas, máscara do top-hat) */
  det?: DetectedCaption;
}

/**
 * Pipeline completo: frames → (IA de visão grátis, opcional) → cores exatas →
 * identificação da fonte → tamanho/posição/contorno → animação.
 */
export async function analyseReference(
  file: Blob,
  preview: { frames: AnalysisFrame[]; duration: number },
  manual: ManualHint | null,
  onStep: (s: AnalysisStep) => void,
  opts: { cloud: boolean; transcript?: Promise<TimedWord[] | null> } = { cloud: true },
): Promise<AnalysisResult> {
  const notes: string[] = [];
  const frames = preview.frames;
  if (!frames.length) throw new MediaError('Não foi possível ler frames deste vídeo.');
  const imgs = await Promise.all(frames.map((f) => loadImg(f.dataUrl)));

  // ---------- 1. Onde está a legenda e o que diz ----------
  let vision: VisionAnalysis = {};
  let usedVision = false;
  const obs: CaptionObs[] = [];
  const transcriptP = opts.transcript ?? Promise.resolve(null);
  let detColors: RGB[] = [[255, 255, 255]];

  const fromDetection = (det: DetectResult) => {
    detColors = det.colors;
    if (import.meta.env.DEV) console.log('DETECT', JSON.stringify(det.captions.map((c) => ({ f: c.frameIdx, box: [c.box.x0, c.box.y0, c.box.x1, c.box.y1].map(Math.round), m: c.marked }))));
    for (const c of det.captions) {
      const img = imgs[c.frameIdx];
      obs.push({
        frameIdx: c.frameIdx,
        img,
        box: clampBox(padBox(c.box, img.w * 0.02, img.h * 0.012), img.w, img.h),
        lines: c.marked,
        highlighted: c.highlighted,
        det: c,
      });
    }
    const letters = det.captions.flatMap((c) => c.marked).join(' ').replace(/[^\p{L}]/gu, '');
    vision = {
      found: det.captions.length > 0,
      textColor: rgbToHex(det.colors[det.mainColor] ?? [255, 255, 255]),
      highlight: det.highlightColor ? { type: 'color', color: rgbToHex(det.highlightColor) } : { type: 'none' },
      emphasis: { present: det.captions.some((c) => c.marked.some((l) => l.includes('*'))) },
      // O OCR troca às vezes maiúsculas/minúsculas: conta a proporção de maiúsculas lidas.
      uppercase: letters.length > 6 && [...letters].filter((ch) => ch !== ch.toLocaleLowerCase()).length / letters.length > 0.7,
    };
  };

  if (manual) {
    // Só é preciso marcar a zona: o texto é lido por OCR (e corrigido pelo áudio, se houver).
    onStep('detect');
    const others = frames.map((_, i) => i).filter((i) => i !== manual.frameIndex);
    const [x0, y0, x1, y1] = manual.box;
    const padY = (y1 - y0) * 0.6;
    const det = await detectCaptions(
      frames.map((f, i) => ({ img: imgs[i], t: f.t })),
      { region: [Math.max(0, x0 - 0.15), Math.max(0, y0 - padY), Math.min(1, x1 + 0.15), Math.min(1, y1 + padY)], frameIdx: [manual.frameIndex, ...others.slice(0, 3)], transcript: (await transcriptP) ?? undefined },
    );
    if (manual.lines?.length && det.captions[0]?.frameIdx === manual.frameIndex) {
      // O utilizador escreveu o texto: substitui o que o OCR leu nesse frame.
      const first = det.captions[0];
      const typed = manual.lines.join(' ').split(/\s+/).filter(Boolean);
      const wordsN = first.lines.reduce((n, l) => n + l.words.length, 0);
      if (typed.length === wordsN) {
        let k = 0;
        first.marked = first.lines.map((l) => l.words.map((w) => {
          const t = typed[k++].replace(/\*/g, '');
          return w.emph || /\*/.test(typed[k - 1]) ? `*${t}*` : t;
        }).join(' '));
      }
    }
    fromDetection(det);
    if (!obs.length) throw new MediaError('Não encontrei texto na zona marcada. Desenha a caixa um pouco maior, à volta da legenda.');
  } else {
    onStep('vision');
    // 1.º: IA de visão gratuita (uma única imagem com 3 frames lado a lado, cabe no limite grátis).
    const pick = pickIndices(frames.length, 3);
    if (opts.cloud) {
      try {
        const strip = await composeStrip(pick.map((i) => frames[i].dataUrl), 300);
        vision = await callVision([strip], pick.length);
        usedVision = true;
        (vision.frames ?? []).forEach((f, k) => {
          const nb = normBox(f.box);
          const lines = (f.lines ?? []).map((l) => String(l).trim()).filter(Boolean);
          if (!f.hasCaption || !nb || !lines.length || k >= pick.length) return;
          const idx = pick[k];
          const img = imgs[idx];
          const box = clampBox(padBox({ x0: nb[0] * img.w, y0: nb[1] * img.h, x1: nb[2] * img.w, y1: nb[3] * img.h }, img.w * 0.03, img.h * 0.015), img.w, img.h);
          obs.push({ frameIdx: idx, img, box, lines, highlighted: f.highlightedWord ?? null });
        });
      } catch (e) {
        console.warn('Visão indisponível, a usar deteção local', e);
        usedVision = false;
        vision = {};
      }
    }
    // 2.º: sem IA (ou se falhou) — deteção local + OCR + áudio.
    if (!obs.length) {
      onStep('detect');
      const det = await detectCaptions(
        frames.map((f, i) => ({ img: imgs[i], t: f.t })),
        { frameIdx: pickIndices(frames.length, 5), transcript: (await transcriptP) ?? undefined },
      );
      fromDetection(det);
      usedVision = false;
    }
    if (!obs.length) throw new MediaError('Não encontrei legendas neste vídeo. Marca a zona da legenda num frame.');
  }

  // ---------- 2. Cores exatas ----------
  onStep('colors');
  const allPx: RGB[] = obs.flatMap((o) => samplePixels(o.img, o.box, 25000));
  const clusters = kmeans(allPx, 6);
  const guessText = hexToRgb(vision.textColor ?? '') ?? pickTextColor(clusters);
  const textRgb = snapColor(refineColor(allPx, guessText) ?? guessText);

  const hlType = vision.highlight?.type ?? 'none';
  let hlRgb: RGB | null = null;
  if (hlType !== 'none' && vision.highlight?.color) {
    const g = hexToRgb(vision.highlight.color);
    if (g && colorDist(g, textRgb) > 60) hlRgb = snapColor(refineColor(allPx, g, 60) ?? g);
  }
  let boxTextRgb: RGB | null = null;
  if (hlType === 'box' && vision.highlight?.textColorOnBox) boxTextRgb = hexToRgb(vision.highlight.textColorOnBox);

  const strokePresent = vision.stroke?.present ?? false;
  let strokeRgb: RGB = hexToRgb(vision.stroke?.color ?? '') ?? [0, 0, 0];
  if (strokePresent) strokeRgb = snapColor(refineColor(allPx, strokeRgb, 60) ?? strokeRgb);

  // ---------- 3. Máscara do texto, linhas, palavras e fontes ----------
  onStep('font');
  const emphGuess = hexToRgb(vision.emphasis?.color ?? '');
  const emphRgb = emphGuess && colorDist(emphGuess, textRgb) > 60 ? snapColor(refineColor(allPx, emphGuess, 60) ?? emphGuess) : null;
  const glyphColors = [textRgb, ...(hlType === 'color' && hlRgb ? [hlRgb] : []), ...(boxTextRgb ? [boxTextRgb] : []), ...(emphRgb ? [emphRgb] : [])];
  const TOL = 58;

  type LineObs = {
    mask: Uint8Array;
    w: number;
    box: Box;
    obsIdx: number;
    frameH: number;
    words: { text: string; emph: boolean; sure?: boolean }[];
    core: Box;
    /** caixas das palavras já conhecidas (deteção local) */
    wordBoxes?: Box[];
  };
  const lineObs: LineObs[] = [];
  const blockCenters: { x: number; y: number }[] = [];
  const alignVotes = { left: 0, center: 0 };
  let maxLineFrac = 0;
  const tols: number[] = [];

  for (let oi = 0; oi < obs.length; oi++) {
    const o = obs[oi];
    if (o.det) {
      // Deteção local: as palavras e a máscara (top-hat) já vêm separadas e limpas.
      const d = o.det;
      const w = o.box.x1 - o.box.x0;
      const h = o.box.y1 - o.box.y0;
      const crop = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) crop[y * w + x] = d.mask[(y + o.box.y0) * o.img.w + x + o.box.x0];
      const rel = (b: Box): Box => ({ x0: b.x0 - o.box.x0, y0: b.y0 - o.box.y0, x1: b.x1 - o.box.x0, y1: b.y1 - o.box.y0 });
      const lineBoxes: Box[] = [];
      for (const ln of d.lines) {
        const lb = rel(ln.box);
        const m = new Uint8Array(w * h);
        for (let y = Math.max(0, lb.y0); y < Math.min(h, lb.y1); y++) for (let x = Math.max(0, lb.x0); x < Math.min(w, lb.x1); x++) m[y * w + x] = crop[y * w + x];
        lineBoxes.push(lb);
        lineObs.push({
          mask: m,
          w,
          box: lb,
          obsIdx: oi,
          frameH: o.img.h,
          words: ln.words.map((x) => ({ text: x.text, emph: x.emph, sure: x.sure })),
          core: lb,
          wordBoxes: ln.words.map((x) => rel(x.box)),
        });
        maxLineFrac = Math.max(maxLineFrac, (lb.x1 - lb.x0) / o.img.w);
      }
      tols.push(58);
      if (lineBoxes.length) {
        const left = Math.min(...lineBoxes.map((b) => b.x0));
        const right = Math.max(...lineBoxes.map((b) => b.x1));
        const top = Math.min(...lineBoxes.map((b) => b.y0));
        const bot = Math.max(...lineBoxes.map((b) => b.y1));
        blockCenters.push({ x: (o.box.x0 + (left + right) / 2) / o.img.w, y: (o.box.y0 + (top + bot) / 2) / o.img.h });
        if (lineBoxes.length >= 2) {
          const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
          if (spread(lineBoxes.map((b) => b.x1 - b.x0)) > w * 0.06) {
            const sl = spread(lineBoxes.map((b) => b.x0));
            const sc = spread(lineBoxes.map((b) => (b.x0 + b.x1) / 2));
            if (sl < sc * 0.5) alignVotes.left++;
            else if (sc < sl * 0.5) alignVotes.center++;
          }
        }
      }
      continue;
    }
    // Se o fundo for parecido com a cor do texto (ex.: texto branco sobre roupa branca),
    // aperta a tolerância para não contar o fundo como letras.
    let tol = TOL;
    let { mask: raw, w, h } = colorMask(o.img, o.box, glyphColors, tol);
    let cover = raw.reduce((a, b) => a + b, 0) / raw.length;
    for (const t of [40, 28, 20]) {
      if (cover <= 0.32) break;
      tol = t;
      ({ mask: raw, w, h } = colorMask(o.img, o.box, glyphColors, tol));
      cover = raw.reduce((a, b) => a + b, 0) / raw.length;
    }
    // Remove "manchas" grandes (fundo) e pontos soltos: as letras são componentes médios.
    const mask = denoise(raw, w, h, Math.max(6, Math.round(o.img.h * 0.00004 * o.img.w * 0.2)));
    removeLarge(mask, w, h, Math.round(h * h * 1.2));
    tols.push(tol);
    const runs = rowRuns(mask, w, h);
    const bounds = maskBounds(mask, w, h);
    if (!bounds || !runs.length) continue;

    const n = Math.min(runs.length, o.lines.length);
    const useRuns = runs.length === o.lines.length ? runs : runs.slice().sort((a, b) => b.y1 - b.y0 - (a.y1 - a.y0)).slice(0, n).sort((a, b) => a.y0 - b.y0);
    const lineBoxes: Box[] = [];
    const comps = components(mask, w, h);
    for (let li = 0; li < n; li++) {
      const r = useRuns[li];
      // Cada letra pertence à linha onde está o seu centro; a caixa usa a letra inteira
      // (não corta ascendentes nem descendentes, nem apanha letras da linha vizinha).
      const core: Box = { x0: 0, y0: r.y0, x1: w, y1: r.y1 };
      const lb = unionOf(comps, core);
      if (!lb) continue;
      lineBoxes.push(lb);
      const words = o.lines[li]
        .split(/\s+/)
        .filter(Boolean)
        .map((t) => ({ text: t.replace(/\*/g, ''), emph: /\*/.test(t) }));
      lineObs.push({ mask: maskOf(comps, mask, w, core), w, box: lb, obsIdx: oi, frameH: o.img.h, words, core });
      maxLineFrac = Math.max(maxLineFrac, (lb.x1 - lb.x0) / o.img.w);
    }
    if (lineBoxes.length) {
      const left = Math.min(...lineBoxes.map((b) => b.x0));
      const right = Math.max(...lineBoxes.map((b) => b.x1));
      blockCenters.push({ x: (o.box.x0 + (left + right) / 2) / o.img.w, y: (o.box.y0 + (bounds.y0 + bounds.y1) / 2) / o.img.h });
      if (lineBoxes.length >= 2) {
        const lefts = lineBoxes.map((b) => b.x0);
        const centers = lineBoxes.map((b) => (b.x0 + b.x1) / 2);
        const spread = (a: number[]) => Math.max(...a) - Math.min(...a);
        const widthDiff = spread(lineBoxes.map((b) => b.x1 - b.x0));
        // Só dá para decidir quando as linhas têm larguras diferentes.
        if (widthDiff > w * 0.06) {
          if (spread(lefts) < spread(centers) * 0.5) alignVotes.left++;
          else if (spread(centers) < spread(lefts) * 0.5) alignVotes.center++;
        }
      }
    }
  }
  if (!lineObs.length) throw new MediaError('Não consegui isolar as letras da legenda. Experimenta outro frame ou marca a legenda à mão.');

  // Divide cada linha em palavras e separa palavras normais das palavras-chave.
  const mainTargets: (MatchTarget & { frameH: number })[] = [];
  const emphTargets: (MatchTarget & { frameH: number })[] = [];
  const hasEmphasis = (vision.emphasis?.present ?? false) || lineObs.some((l) => l.words.some((x) => x.emph));
  for (const l of lineObs) {
    // Separa as palavras pelos maiores espaços dentro da faixa central da linha e depois
    // recupera cada palavra completa pelas letras cujo centro cai nessa coluna.
    const coreBox = { x0: l.box.x0, y0: l.core.y0, x1: l.box.x1, y1: l.core.y1 };
    if (l.wordBoxes) {
      // Só as palavras lidas com segurança servem para identificar a fonte.
      const anySure = lineObs.some((x) => x.words.some((y) => y.sure));
      let run: { boxes: Box[]; text: string[] } = { boxes: [], text: [] };
      const flushRun = () => {
        if (run.boxes.length) {
          const b = { x0: run.boxes[0].x0, y0: Math.min(...run.boxes.map((x) => x.y0)), x1: run.boxes[run.boxes.length - 1].x1, y1: Math.max(...run.boxes.map((x) => x.y1)) };
          mainTargets.push({ mask: l.mask, w: l.w, box: b, text: run.text.join(' '), frameH: l.frameH });
        }
        run = { boxes: [], text: [] };
      };
      l.words.forEach((wd, i) => {
        const ok = (!anySure || wd.sure) && wd.text.replace(/[^\p{L}\p{N}]/gu, '').length > 0 && !/^o+$/.test(wd.text);
        if (!ok) return flushRun();
        if (wd.emph) {
          flushRun();
          emphTargets.push({ mask: l.mask, w: l.w, box: l.wordBoxes![i], text: wd.text, frameH: l.frameH });
        } else {
          run.boxes.push(l.wordBoxes![i]);
          run.text.push(wd.text);
        }
      });
      flushRun();
      continue;
    }
    const split = hasEmphasis ? splitWords(l.mask, l.w, coreBox, l.words.length) : null;
    const boxes = split
      ? split.map((b, i) => {
          const left = i === 0 ? l.box.x0 : (split[i - 1].x1 + b.x0) / 2;
          const right = i === split.length - 1 ? l.box.x1 : (b.x1 + split[i + 1].x0) / 2;
          return unionOf(components(l.mask, l.w, l.mask.length / l.w), { x0: left, y0: 0, x1: right, y1: l.mask.length / l.w }) ?? b;
        })
      : null;
    if (boxes) {
      // Junta palavras normais seguidas num só alvo (mais letras → comparação mais fiável).
      let run: { boxes: Box[]; text: string[] } = { boxes: [], text: [] };
      const flushRun = () => {
        if (!run.boxes.length) return;
        const b = { x0: run.boxes[0].x0, y0: Math.min(...run.boxes.map((x) => x.y0)), x1: run.boxes[run.boxes.length - 1].x1, y1: Math.max(...run.boxes.map((x) => x.y1)) };
        mainTargets.push({ mask: l.mask, w: l.w, box: b, text: run.text.join(' '), frameH: l.frameH });
        run = { boxes: [], text: [] };
      };
      l.words.forEach((wd, i) => {
        if (wd.emph) {
          flushRun();
          emphTargets.push({ mask: l.mask, w: l.w, box: boxes[i], text: wd.text, frameH: l.frameH });
        } else {
          run.boxes.push(boxes[i]);
          run.text.push(wd.text);
        }
      });
      flushRun();
    } else if (!l.words.some((x) => x.emph)) {
      mainTargets.push({ mask: l.mask, w: l.w, box: l.box, text: l.words.map((x) => x.text).join(' '), frameH: l.frameH });
    }
  }
  if (hasEmphasis && !emphTargets.length) notes.push('Vi duas fontes mas não consegui separar as palavras-chave; ajusta a fonte de destaque à mão se for preciso.');

  const italicMain = vision.italic ?? false;
  const bestMain = mainTargets.slice().sort((a, b) => b.text.length - a.text.length).slice(0, 4);
  const fonts = bestMain.length
    ? await matchFont(bestMain, { italic: italicMain, guesses: (vision.fontGuesses ?? []).filter((g) => !!findFont(g)), category: vision.fontCategory, weightHint: vision.fontWeight })
    : [];
  const top = fonts[0];
  if (!top) throw new MediaError('Não foi possível identificar a fonte.');
  if (top.score < 0.45) notes.push('A fonte original não está no catálogo; escolhi a mais parecida.');

  const emphasisFonts = emphTargets.length
    ? await matchFont(emphTargets.slice(0, 5), {
        italic: vision.emphasis?.italic ?? null,
        guesses: (vision.emphasis?.fontGuesses ?? []).filter((g) => !!findFont(g)),
        category: vision.emphasis?.fontCategory,
        weightHint: vision.emphasis?.weight,
      })
    : [];
  let topE: FontCandidate | undefined = emphasisFonts[0];

  // Tamanho: altura da tinta no vídeo vs altura da tinta da fonte escolhida a 100px.
  const erosion = 2 + (TOL - median(tols.length ? tols : [TOL])) * 0.04;
  // Tamanho = altura real da tinta / altura da mesma palavra desenhada a 100px (por palavra).
  const sizesFor = (ts: { box: Box; frameH: number }[], f: FontCandidate) =>
    ts
      .map((t, i) => (t.box.y1 - t.box.y0 + erosion) / (f.inks[i] / 100) / t.frameH)
      .filter((v) => Number.isFinite(v) && v > 0.008 && v < 0.4);
  const sizes = sizesFor(bestMain, top).filter((v) => v < 0.25);
  const fontSize = sizes.length ? median(sizes) : 0.05;
  const fontPx0 = fontSize * bestMain[0].frameH;
  let emphasisScale = vision.emphasis?.sizeRatio && vision.emphasis.sizeRatio > 0.8 && vision.emphasis.sizeRatio < 3.5 ? vision.emphasis.sizeRatio : 1.6;
  if (topE) {
    const es = sizesFor(emphTargets.slice(0, 5), topE);
    if (es.length) emphasisScale = clamp(median(es) / fontSize, 0.8, 3);
    // Palavra-chave "falsa": mesmo tipo de letra e quase o mesmo tamanho → não há destaque.
    const sameKind = findFont(topE.family)?.category === findFont(top.family)?.category && topE.italic === top.italic;
    if (emphasisScale < 1.18 && (sameKind || !usedVision)) {
      topE = undefined;
      emphasisScale = 1;
    }
  }

  let strokeWidth = 0;
  const t0 = lineObs.slice().sort((a, b) => b.box.x1 - b.box.x0 - (a.box.x1 - a.box.x0))[0];
  const o0 = obs[t0.obsIdx];
  if (strokePresent) {
    const est = estimateStroke(o0.img, o0.box, t0.mask, t0.w, strokeRgb, fontPx0);
    const fallback = { thin: 0.07, medium: 0.12, thick: 0.2 }[vision.stroke?.thickness ?? 'medium'];
    strokeWidth = est !== null ? clamp(est / fontPx0, 0.03, 0.32) : fallback;
  } else if (!usedVision) {
    const dark = clusters.map((c) => c.color).sort((a, b) => luminance(a) - luminance(b))[0] ?? [0, 0, 0];
    // Contorno a sério = anel escuro e uniforme colado a quase todas as letras (uma sombra suave não é).
    const ring = ringDarkness(o0.img, o0.box, t0.mask, t0.w);
    if (luminance(dark) < 70 && colorDist(dark, textRgb) > 150 && ring > 0.72) {
      const est = estimateStroke(o0.img, o0.box, t0.mask, t0.w, dark, fontPx0);
      if (est !== null && est / fontPx0 >= 0.04) {
        strokeWidth = clamp(est / fontPx0, 0.03, 0.32);
        strokeRgb = snapColor(dark);
      }
    }
  }

  // ---------- 4. Animação ----------
  onStep('motion');
  const centerY = blockCenters.length ? median(blockCenters.map((c) => c.y)) : 0.7;
  const centerX = blockCenters.length ? median(blockCenters.map((c) => c.x)) : 0.5;
  const bandH = Math.max(fontSize * Math.max(2, emphasisScale) * 3, 0.12);
  let motion = null as ReturnType<typeof analyseMotion> | null;
  try {
    const seq = await sampleSequence(file, preview.duration, 5, 20, 360);
    motion = analyseMotion(seq, { y0: centerY - bandH / 2, y1: centerY + bandH / 2 }, glyphColors, TOL, obs.some((o) => o.det) ? (img, box) => thinTextMask(img, box, detColors) : undefined);
  } catch (e) {
    console.warn('Análise de movimento falhou', e);
  }
  if (!motion || motion.events < 2) notes.push('Poucas mudanças de legenda observadas; a animação é uma estimativa.');

  // ---------- 5. Montar o estilo ----------
  const lineCounts = obs.map((o) => o.lines.length);
  const wordCounts = obs.map((o) => o.lines.join(' ').split(/\s+/).filter(Boolean).length);
  const maxWords = clamp(Math.round(Math.max(vision.maxWordsVisible ?? 0, ...wordCounts)), 1, 10);
  const maxLines = clamp(Math.round(vision.maxLines ?? Math.max(...lineCounts)), 1, 3);
  const allText = obs.flatMap((o) => o.lines).join(' ').replace(/\*/g, '');
  const letters = allText.replace(/[^\p{L}]/gu, '');
  const uppercase = vision.uppercase ?? (letters.length > 0 && letters === letters.toLocaleUpperCase());
  const hasPunct = vision.punctuation ?? /[.,!?]/.test(allText);

  // Sem IA: texto claro sem contorno quase sempre leva uma sombra suave por baixo (legibilidade).
  const shadowPresent = vision.shadow?.present ?? (!usedVision && strokeWidth === 0 && luminance(textRgb) > 170);
  const lineBg = vision.lineBackground?.present ?? false;
  const lineBgRgb = hexToRgb(vision.lineBackground?.color ?? '') ?? [0, 0, 0];

  let highlightMode: CaptionStyle['highlightMode'] = 'none';
  let activeScale = 1;
  if (hlType === 'color' && hlRgb) highlightMode = 'color';
  if (hlType === 'box' && hlRgb) highlightMode = 'box';
  if (hlType === 'scale') activeScale = 1.15;

  const align = alignVotes.left > alignVotes.center ? 'left' : alignVotes.center > alignVotes.left ? 'center' : (vision.align ?? 'center');
  // Palavra a palavra: o vídeo mostra frases incompletas, ou o movimento revela acrescentos.
  const progressive = motion?.wordAnimation === 'reveal' || (vision.partialWords ?? false);
  const emphCount = obs.reduce((n, o) => n + o.lines.join(' ').split(/\s+/).filter((x) => x.includes('*')).length, 0);
  const totalWords = wordCounts.reduce((a, b) => a + b, 0);

  const style = normalizeStyle({
    id: '',
    name: '',
    fontFamily: top.family,
    fontWeight: top.weight,
    italic: top.italic,
    fontSize: round(fontSize, 4),
    letterSpacing: top.letterSpacing,
    uppercase,
    removePunctuation: !hasPunct,
    textColor: rgbToHex(textRgb),
    upcomingColor: rgbToHex(textRgb),
    strokeWidth: round(strokeWidth, 3),
    strokeColor: rgbToHex(strokeRgb),
    shadowOpacity: shadowPresent ? (vision.shadow?.soft === false ? 0.7 : 0.4) : 0,
    shadowColor: rgbToHex(hexToRgb(vision.shadow?.color ?? '') ?? [0, 0, 0]),
    shadowBlur: vision.shadow?.soft === false ? 0.05 : 0.4,
    shadowOffsetY: vision.shadow?.soft === false ? 0.08 : 0.03,
    highlightMode,
    highlightColor: hlRgb ? rgbToHex(hlRgb) : '#FFE500',
    highlightTextColor: boxTextRgb ? rgbToHex(boxTextRgb) : '#FFFFFF',
    activeScale,
    lineBackground: lineBg,
    lineBackgroundColor: rgbToHex(lineBgRgb),
    lineBackgroundOpacity: clamp(vision.lineBackground?.opacity ?? 0.65, 0.2, 1),
    emphasisMode: hasEmphasis && topE ? 'auto' : 'none',
    emphasisFontFamily: topE?.family ?? 'Instrument Serif',
    emphasisFontWeight: topE?.weight ?? 400,
    emphasisItalic: topE?.italic ?? true,
    emphasisScale: round(emphasisScale, 2),
    emphasisColor: rgbToHex(emphRgb ?? textRgb),
    emphasisLetterSpacing: topE?.letterSpacing ?? 0,
    emphasisEvery: emphCount ? clamp(Math.round(totalWords / emphCount), 2, 8) : 3,
    textAlign: align,
    lineHeight: maxLines > 1 && hasEmphasis ? 1.3 : 1.12,
    maxWords,
    maxLines,
    maxWidth: round(clamp(maxLineFrac + 0.08, 0.45, 0.92), 3),
    positionY: round(clamp(centerY, 0.08, 0.92), 3),
    positionX: round(clamp(centerX, 0.2, 0.8), 3),
    pageAnimation: progressive ? 'none' : (motion?.pageAnimation ?? 'pop'),
    wordAnimation: maxWords > 1 && progressive ? (motion?.wordAnimation === 'reveal' && !vision.partialWords ? 'reveal' : 'fade') : 'none',
  });
  if (Math.abs(style.positionX - 0.5) < 0.04) style.positionX = 0.5;

  const refObs = obs.slice().sort((a, b) => b.lines.join(' ').length - a.lines.join(' ').length)[0];
  const f = refObs.img;
  onStep('done');
  return {
    style,
    fonts: fonts.slice(0, 5),
    emphasisFonts: emphasisFonts.slice(0, 5),
    reference: {
      dataUrl: frames[refObs.frameIdx].dataUrl,
      lines: refObs.lines,
      highlighted: refObs.highlighted,
      box: [refObs.box.x0 / f.w, refObs.box.y0 / f.h, refObs.box.x1 / f.w, refObs.box.y1 / f.h],
    },
    notes,
    usedVision,
  };
}

/** Apaga componentes ligados muito grandes (áreas de fundo, não letras). */
function removeLarge(mask: Uint8Array, w: number, h: number, maxArea: number) {
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  const comp: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    stack.length = 0;
    comp.length = 0;
    stack.push(i);
    seen[i] = 1;
    let x0 = w;
    let x1 = 0;
    while (stack.length) {
      const j = stack.pop()!;
      comp.push(j);
      const x = j % w;
      const y = (j / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (x > 0 && mask[j - 1] && !seen[j - 1]) (seen[j - 1] = 1), stack.push(j - 1);
      if (x < w - 1 && mask[j + 1] && !seen[j + 1]) (seen[j + 1] = 1), stack.push(j + 1);
      if (y > 0 && mask[j - w] && !seen[j - w]) (seen[j - w] = 1), stack.push(j - w);
      if (y < h - 1 && mask[j + w] && !seen[j + w]) (seen[j + w] = 1), stack.push(j + w);
    }
    // Uma letra nunca é mais larga do que ~1,5× a altura da caixa nem tão grande em área.
    if (comp.length > maxArea || x1 - x0 > h * 1.6) for (const j of comp) mask[j] = 0;
  }
}

function estimateStroke(img: Img, box: Box, fillMask: Uint8Array, w: number, strokeRgb: RGB, fontPx: number): number | null {
  const h = box.y1 - box.y0;
  const r = Math.max(2, Math.round(fontPx * 0.35));
  const ring = dilate(fillMask, w, h, r);
  const { mask: strokeMask } = colorMask(img, box, [strokeRgb], 55);
  let area = 0;
  let perim = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (fillMask[i]) {
        if (!fillMask[i - 1] || !fillMask[i + 1] || !fillMask[i - w] || !fillMask[i + w]) perim++;
      } else if (ring[i] && strokeMask[i]) area++;
    }
  }
  if (perim < 20) return null;
  // Os píxeis de transição (anti-aliasing) entre letra e contorno não entram em nenhuma das máscaras.
  return area / perim + 0.6;
}

/** Fração dos pixels à volta das letras que é muito escura (≈1 = contorno nítido). */
function ringDarkness(img: Img, box: Box, mask: Uint8Array, w: number): number {
  const h = mask.length / w;
  let n = 0;
  let dark = 0;
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      // Anel a 2 px das letras (o pixel colado é a borda suavizada, meio claro, meio escuro).
      if (mask[i] || mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w]) continue;
      if (y < 2 || y >= h - 2 || x < 2 || x >= w - 2) continue;
      if (!(mask[i - 2] || mask[i + 2] || mask[i - 2 * w] || mask[i + 2 * w])) continue;
      const p = ((y + box.y0) * img.w + x + box.x0) * 4;
      n++;
      if (luminance([img.data[p], img.data[p + 1], img.data[p + 2]]) < 75) dark++;
    }
  return n ? dark / n : 0;
}

export async function sampleSequence(file: Blob, duration: number, seconds: number, fps: number, width: number) {
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return [];
    const first = await track.getFirstTimestamp();
    const start = first + Math.max(0, duration * 0.35);
    const end = Math.min(first + duration, start + seconds);
    const times: number[] = [];
    for (let t = start; t < end; t += 1 / fps) times.push(t);
    const sink = new CanvasSink(track, { width });
    const out: { t: number; img: Img }[] = [];
    for await (const c of sink.canvasesAtTimestamps(times)) {
      if (c) out.push({ t: c.timestamp, img: toImg(c.canvas, c.canvas.width, c.canvas.height) });
    }
    return out;
  } finally {
    input.dispose();
  }
}

/** Junta vários frames lado a lado numa só imagem (a IA grátis conta tokens por imagem). */
async function composeStrip(dataUrls: string[], width: number): Promise<string> {
  const bmps = await Promise.all(dataUrls.map(async (u) => createImageBitmap(await (await fetch(u)).blob())));
  const h = Math.round((bmps[0].height * width) / bmps[0].width);
  const c = new OffscreenCanvas(width * bmps.length + 6 * (bmps.length - 1), h);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  bmps.forEach((b, i) => {
    ctx.drawImage(b, i * (width + 6), 0, width, h);
    b.close();
  });
  return canvasToDataUrl(c, 0.8);
}


/** Sem IA: a cor do texto costuma ser a mais clara/saturada entre os grupos frequentes. */
function pickTextColor(clusters: { color: RGB; count: number }[]): RGB {
  const total = clusters.reduce((s, c) => s + c.count, 0);
  const cands = clusters.filter((c) => c.count > total * 0.04);
  const scored = (cands.length ? cands : clusters).map((c) => ({ c: c.color, s: luminance(c.color) + saturation(c.color) * 120 }));
  scored.sort((a, b) => b.s - a.s);
  return scored[0]?.c ?? [255, 255, 255];
}

function pickIndices(n: number, k: number): number[] {
  if (n <= k) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: k }, (_, i) => Math.round(((i + 0.5) * n) / k - 0.5));
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
function median(a: number[]): number {
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
