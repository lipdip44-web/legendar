import { CanvasSink } from 'mediabunny';
import { FONT_CATALOG, findFont, type FontCategory } from '../captions/fontCatalog';
import { normalizeStyle } from '../captions/presets';
import type { CaptionStyle } from '../types';
import { canvasToDataUrl, MediaError, openInput } from '../media/probe';
import { colorDist, hexToRgb, kmeans, luminance, refineColor, rgbToHex, saturation, snapColor, type RGB } from './colors';
import { matchFont, type FontCandidate } from './fontMatch';
import { analyseMotion } from './motion';
import { clampBox, colorMask, denoise, dilate, maskBounds, padBox, rowRuns, samplePixels, toImg, type Box, type Img } from './raster';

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
  maxWordsVisible?: number;
  maxLines?: number;
  punctuation?: boolean;
}

export interface ManualHint {
  /** Índice do frame (dos frames de pré-visualização) onde o utilizador marcou a legenda */
  frameIndex: number;
  /** Caixa normalizada 0..1 */
  box: [number, number, number, number];
  /** Texto que aparece, linha a linha */
  lines: string[];
}

export interface AnalysisFrame {
  t: number;
  dataUrl: string;
}

export interface AnalysisResult {
  style: CaptionStyle;
  fonts: FontCandidate[];
  /** Frame de referência com a legenda, para comparação lado a lado */
  reference: { dataUrl: string; lines: string[]; highlighted: string | null; box: [number, number, number, number] };
  notes: string[];
  usedVision: boolean;
}

export type AnalysisStep = 'frames' | 'vision' | 'colors' | 'font' | 'motion' | 'done';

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

async function callVision(images: string[]): Promise<VisionAnalysis> {
  const res = await fetch('/api/vision', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ images, fonts: FONT_CATALOG.map((f) => f.family) }),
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
): Promise<AnalysisResult> {
  const notes: string[] = [];
  const frames = preview.frames;
  if (!frames.length) throw new MediaError('Não foi possível ler frames deste vídeo.');
  const imgs = await Promise.all(frames.map((f) => loadImg(f.dataUrl)));

  // ---------- 1. Onde está a legenda e o que diz ----------
  let vision: VisionAnalysis = {};
  let usedVision = false;
  const obs: CaptionObs[] = [];

  if (manual) {
    const img = imgs[manual.frameIndex];
    const [x0, y0, x1, y1] = manual.box;
    obs.push({
      frameIdx: manual.frameIndex,
      img,
      box: clampBox({ x0: x0 * img.w, y0: y0 * img.h, x1: x1 * img.w, y1: y1 * img.h }, img.w, img.h),
      lines: manual.lines,
      highlighted: null,
    });
  } else {
    onStep('vision');
    // Escolhe 3 frames espalhados e envia-os reduzidos.
    const pick = pickIndices(frames.length, 3);
    const small = await Promise.all(pick.map((i) => shrinkDataUrl(frames[i].dataUrl, 540)));
    vision = await callVision(small);
    usedVision = true;
    if (vision.found === false) throw new MediaError('Não encontrei legendas neste vídeo. Experimenta outro vídeo ou marca a legenda à mão.');
    (vision.frames ?? []).forEach((f, k) => {
      const nb = normBox(f.box);
      const lines = (f.lines ?? []).map((l) => String(l).trim()).filter(Boolean);
      if (!f.hasCaption || !nb || !lines.length) return;
      const idx = pick[k];
      const img = imgs[idx];
      const box = clampBox(
        padBox({ x0: nb[0] * img.w, y0: nb[1] * img.h, x1: nb[2] * img.w, y1: nb[3] * img.h }, img.w * 0.03, img.h * 0.015),
        img.w,
        img.h,
      );
      obs.push({ frameIdx: idx, img, box, lines, highlighted: f.highlightedWord ?? null });
    });
    if (!obs.length) throw new MediaError('A IA não conseguiu localizar a legenda. Marca-a à mão no frame.');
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

  // ---------- 3. Máscara do texto, linhas e fonte ----------
  onStep('font');
  const glyphColors = [textRgb, ...(hlType === 'color' && hlRgb ? [hlRgb] : []), ...(boxTextRgb ? [boxTextRgb] : [])];
  const TOL = 58;
  type LineTarget = { mask: Uint8Array; w: number; box: Box; text: string; frameH: number; obsIdx: number };
  const targets: LineTarget[] = [];
  const blockCenters: number[] = [];
  let maxLineFrac = 0;

  for (let oi = 0; oi < obs.length; oi++) {
    const o = obs[oi];
    const { mask: raw, w, h } = colorMask(o.img, o.box, glyphColors, TOL);
    const mask = denoise(raw, w, h, Math.max(6, Math.round(o.img.h * 0.00004 * o.img.w * 0.2)));
    const runs = rowRuns(mask, w, h);
    const bounds = maskBounds(mask, w, h);
    if (!bounds || !runs.length) continue;
    blockCenters.push((o.box.y0 + (bounds.y0 + bounds.y1) / 2) / o.img.h);

    // Emparelha faixas detetadas com as linhas lidas (por ordem).
    const n = Math.min(runs.length, o.lines.length);
    const useRuns = runs.length === o.lines.length ? runs : runs.slice().sort((a, b) => b.y1 - b.y0 - (a.y1 - a.y0)).slice(0, n).sort((a, b) => a.y0 - b.y0);
    for (let li = 0; li < n; li++) {
      const r = useRuns[li];
      const lb = maskBounds(mask, w, h, { x0: 0, y0: r.y0, x1: w, y1: r.y1 });
      if (!lb) continue;
      targets.push({ mask, w, box: lb, text: o.lines[li], frameH: o.img.h, obsIdx: oi });
      maxLineFrac = Math.max(maxLineFrac, (lb.x1 - lb.x0) / o.img.w);
    }
  }
  if (!targets.length) throw new MediaError('Não consegui isolar as letras da legenda. Experimenta outro frame ou marca a legenda à mão.');

  // Usa as linhas mais longas (melhor sinal para a forma das letras).
  const best = targets.slice().sort((a, b) => b.text.length - a.text.length).slice(0, 3);
  const italic = vision.italic ?? false;
  const fonts = await matchFont(best, {
    italic,
    guesses: (vision.fontGuesses ?? []).filter((g) => !!findFont(g)),
    category: vision.fontCategory,
    weightHint: vision.fontWeight,
  });
  const top = fonts[0];
  if (!top) throw new MediaError('Não foi possível identificar a fonte.');
  if (top.score < 0.45) notes.push('A fonte original não está no catálogo; escolhi a mais parecida.');

  // Tamanho: altura da tinta no vídeo vs altura da tinta da fonte escolhida a 100px.
  const sizes = best.map((t) => (t.box.y1 - t.box.y0 + 2) / (top.inkHeightAt100 / 100) / t.frameH).filter((s) => s > 0.01 && s < 0.25);
  const fontSize = sizes.length ? median(sizes) : 0.05;
  const fontPx0 = fontSize * best[0].frameH;

  // Espessura do contorno: área de píxeis da cor do contorno à volta das letras / perímetro.
  let strokeWidth = 0;
  const t0 = best[0];
  const o0 = obs[t0.obsIdx];
  if (strokePresent) {
    const est = estimateStroke(o0.img, o0.box, t0.mask, t0.w, strokeRgb, fontPx0);
    const fallback = { thin: 0.07, medium: 0.12, thick: 0.2 }[vision.stroke?.thickness ?? 'medium'];
    strokeWidth = est !== null ? clamp(est / fontPx0, 0.03, 0.32) : fallback;
  } else if (!usedVision) {
    // Sem IA: testa se há um contorno escuro à volta das letras.
    const dark = clusters.map((c) => c.color).sort((a, b) => luminance(a) - luminance(b))[0] ?? [0, 0, 0];
    if (luminance(dark) < 70 && colorDist(dark, textRgb) > 150) {
      const est = estimateStroke(o0.img, o0.box, t0.mask, t0.w, dark, fontPx0);
      if (est !== null && est / fontPx0 >= 0.04) {
        strokeWidth = clamp(est / fontPx0, 0.03, 0.32);
        strokeRgb = snapColor(dark);
      }
    }
  }

  // ---------- 4. Animação ----------
  onStep('motion');
  const centerY = blockCenters.length ? median(blockCenters) : 0.7;
  const bandH = Math.max(fontSize * 4, 0.12);
  let motion = null as ReturnType<typeof analyseMotion> | null;
  try {
    const seq = await sampleSequence(file, preview.duration, 5, 20, 360);
    motion = analyseMotion(seq, { y0: centerY - bandH / 2, y1: centerY + bandH / 2 }, glyphColors, TOL);
  } catch (e) {
    console.warn('Análise de movimento falhou', e);
  }
  if (!motion || motion.events < 2) notes.push('Poucas mudanças de legenda observadas; a animação é uma estimativa.');

  // ---------- 5. Montar o estilo ----------
  const lineCounts = obs.map((o) => o.lines.length);
  const wordCounts = obs.map((o) => o.lines.join(' ').split(/\s+/).filter(Boolean).length);
  const maxWords = clamp(Math.round(vision.maxWordsVisible ?? Math.max(...wordCounts)), 1, 8);
  const maxLines = clamp(Math.round(vision.maxLines ?? Math.max(...lineCounts)), 1, 3);
  const allText = obs.flatMap((o) => o.lines).join(' ');
  const letters = allText.replace(/[^\p{L}]/gu, '');
  const uppercase = vision.uppercase ?? (letters.length > 0 && letters === letters.toLocaleUpperCase());
  const hasPunct = vision.punctuation ?? /[.,!?]/.test(allText);

  const shadowPresent = vision.shadow?.present ?? false;
  const lineBg = vision.lineBackground?.present ?? false;
  const lineBgRgb = hexToRgb(vision.lineBackground?.color ?? '') ?? [0, 0, 0];

  let highlightMode: CaptionStyle['highlightMode'] = 'none';
  let activeScale = 1;
  if (hlType === 'color' && hlRgb) highlightMode = 'color';
  if (hlType === 'box' && hlRgb) highlightMode = 'box';
  if (hlType === 'scale') activeScale = 1.15;

  const style = normalizeStyle({
    id: '',
    name: '',
    fontFamily: top.family,
    fontWeight: top.weight,
    italic,
    fontSize: round(fontSize, 4),
    uppercase,
    removePunctuation: !hasPunct,
    textColor: rgbToHex(textRgb),
    upcomingColor: rgbToHex(textRgb),
    strokeWidth: round(strokeWidth, 3),
    strokeColor: rgbToHex(strokeRgb),
    shadowOpacity: shadowPresent ? 0.6 : 0,
    shadowColor: rgbToHex(hexToRgb(vision.shadow?.color ?? '') ?? [0, 0, 0]),
    shadowBlur: vision.shadow?.soft === false ? 0.05 : 0.3,
    shadowOffsetY: vision.shadow?.soft === false ? 0.08 : 0.05,
    highlightMode,
    highlightColor: hlRgb ? rgbToHex(hlRgb) : '#FFE500',
    highlightTextColor: boxTextRgb ? rgbToHex(boxTextRgb) : '#FFFFFF',
    activeScale,
    lineBackground: lineBg,
    lineBackgroundColor: rgbToHex(lineBgRgb),
    lineBackgroundOpacity: clamp(vision.lineBackground?.opacity ?? 0.65, 0.2, 1),
    maxWords,
    maxLines,
    maxWidth: round(clamp(maxLineFrac + 0.08, 0.5, 0.92), 3),
    positionY: round(clamp(centerY, 0.08, 0.92), 3),
    pageAnimation: motion?.pageAnimation ?? 'pop',
    wordAnimation: maxWords > 1 ? (motion?.wordAnimation ?? 'none') : 'none',
  });

  const refObs = obs.slice().sort((a, b) => b.lines.join(' ').length - a.lines.join(' ').length)[0];
  const f = refObs.img;
  onStep('done');
  return {
    style,
    fonts: fonts.slice(0, 5),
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

async function shrinkDataUrl(dataUrl: string, width: number): Promise<string> {
  const blob = await (await fetch(dataUrl)).blob();
  const bmp = await createImageBitmap(blob);
  const h = Math.round((bmp.height * width) / bmp.width);
  const c = new OffscreenCanvas(width, h);
  c.getContext('2d')!.drawImage(bmp, 0, 0, width, h);
  bmp.close();
  return canvasToDataUrl(c, 0.82);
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
