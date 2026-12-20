import { CanvasSink } from 'mediabunny';
import { FONT_CATALOG, findFont, type FontCategory } from '../captions/fontCatalog';
import { normalizeStyle } from '../captions/presets';
import type { CaptionStyle } from '../types';
import { canvasToDataUrl, MediaError, openInput } from '../media/probe';
import { colorDist, hexToRgb, kmeans, luminance, refineColor, rgbToHex, saturation, snapColor, type RGB } from './colors';
import { detectCaptions, thinTextMask, type DetectedCaption, type DetectResult, type TimedWord } from './detect';
import { callGemini, makeClip, type GeminiAnalysis } from './gemini';
import { matchFont, splitWords, type FontCandidate, type MatchTarget } from './fontMatch';
import { buildFontFromVideo } from './glyphFont';
import { saveCustomFont } from '../captions/customFonts';
import { GOOD_SCORE, identifyFont, isExactMatch, looksMonospace } from './fontId';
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
  /** a fonte encontrada é (quase) igual à do vídeo */
  exactFont: boolean;
  /** nome da fonte criada a partir do vídeo (se foi preciso) */
  createdFont: string | null;
  /** quem ajudou: 'gemini' | 'groq' | 'local' */
  engine: 'gemini' | 'groq' | 'local';
  /** variantes de fonte comparadas */
  fontsTested: number;
  /** palavras do vídeo (máscaras) para criar a fonte a partir das letras, se preciso */
  glyphSource: GlyphSample[];
}

/** Uma palavra do vídeo com texto conhecido e a sua máscara (para criar a fonte). */
export interface GlyphSample {
  mask: Uint8Array;
  w: number;
  box: Box;
  text: string;
  emph: boolean;
}

export type AnalysisStep = 'frames' | 'detect' | 'ai' | 'vision' | 'colors' | 'font' | 'glyphs' | 'motion' | 'done';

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

/** Sombra dura: deslocamento (px) e cor que aparecem sempre junto às letras. */
function detectHardShadow(obs: { img: Img; det?: DetectedCaption }[], textRgb: RGB): { dx: number; dy: number; color: RGB } | null {
  const cands: { dx: number; dy: number; color: RGB; score: number }[] = [];
  const withDet = obs.filter((o) => o.det).slice(0, 6);
  if (!withDet.length) return null;
  const sample = (dx: number, dy: number): RGB[] => {
    const px: RGB[] = [];
    for (const o of withDet) {
      const { img } = o;
      const m = o.det!.mask;
      const b = o.det!.box;
      for (let y = b.y0; y < b.y1; y++)
        for (let x = b.x0; x < b.x1; x++) {
          if (!m[y * img.w + x]) continue;
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= img.w || yy >= img.h || m[yy * img.w + xx]) continue;
          const i = (yy * img.w + xx) * 4;
          const p: RGB = [img.data[i], img.data[i + 1], img.data[i + 2]];
          if (colorDist(p, textRgb) < 70) continue;
          px.push(p);
        }
    }
    return px;
  };
  const dominant = (px: RGB[]) => {
    const ks = kmeans(px.length > 3000 ? px.filter((_, i) => i % Math.ceil(px.length / 3000) === 0) : px, 3).sort((a, b) => b.count - a.count);
    const totalN = ks.reduce((a, k) => a + k.count, 0);
    return { color: ks[0].color.map(Math.round) as RGB, frac: ks[0].count / totalN };
  };
  for (let dy = 0; dy <= 5; dy++)
    for (let dx = -2; dx <= 5; dx++) {
      if (dx * dx + dy * dy < 2) continue;
      const px = sample(dx, dy);
      if (px.length < 120) continue;
      const d = dominant(px);
      // Cor de sombra: mais escura que o texto e consistente.
      if (luminance(d.color) > luminance(textRgb) - 50) continue;
      cands.push({ dx, dy, color: d.color, score: d.frac * Math.min(1, px.length / 300) });
    }
  // Fundo: a mesma medição longe das letras. Se lá aparece a mesma cor, não é sombra.
  const far = [...sample(0, 16), ...sample(16, 0), ...sample(-16, 0), ...sample(0, -16)];
  const bg = far.length > 120 ? dominant(far) : null;
  if (import.meta.env.DEV) console.log('SHADOWCANDS', withDet.length, JSON.stringify(cands.sort((a, b) => b.score - a.score).slice(0, 6)));
  if (!cands.length) return null;
  const top = Math.max(...cands.map((c) => c.score));
  if (top < 0.6) return null;
  const bestPre = cands.reduce((a, b) => (b.score > a.score ? b : a));
  if (bg && colorDist(bg.color, bestPre.color) < 55 && bg.frac > top * 0.7) return null;
  // Deslocamento: média dos que encaixam quase tão bem como o melhor.
  const good = cands.filter((c) => c.score >= top * 0.95);
  const bestC = cands.reduce((a, b) => (b.score > a.score ? b : a));
  const best = { dx: good.reduce((a, c) => a + c.dx, 0) / good.length, dy: good.reduce((a, c) => a + c.dy, 0) / good.length, color: bestC.color };
  // Cor mais pura: mediana dos píxeis próximos da média
  return { dx: best.dx, dy: best.dy, color: best.color };
}

/**
 * Recortes das palavras em ALTA resolução (o vídeo original, até 1440 px de largura), para
 * desenhar a fonte criada com letras nítidas. As caixas vêm da análise a 720 px; a máscara é
 * a cor exata do texto, só junto às letras já detetadas.
 */
async function hiResWords(
  file: Blob,
  items: { frameT: number; lowW: number; lowMask: Uint8Array; lowBox: Box; boxes: Box[]; texts: string[] }[],
  colors: RGB[],
  tol: number,
): Promise<{ words: { mask: Uint8Array; w: number; box: Box; text: string }[]; scale: number } | null> {
  if (!items.length) return null;
  const input = openInput(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) return null;
    const nativeW = await track.getDisplayWidth();
    const W = Math.min(1440, nativeW);
    const times = [...new Set(items.map((i) => i.frameT))].sort((a, b) => a - b);
    const sink = new CanvasSink(track, { width: W });
    const byT = new Map<number, Img>();
    let k = 0;
    for await (const c of sink.canvasesAtTimestamps(times)) {
      const t = times[k++];
      if (c) byT.set(t, toImg(c.canvas, c.canvas.width, c.canvas.height));
    }
    const out: { mask: Uint8Array; w: number; box: Box; text: string }[] = [];
    let scale = 1;
    for (const it of items) {
      const img = byT.get(it.frameT);
      if (!img) continue;
      const sc = img.w / it.lowW;
      scale = sc;
      const lb = it.lowBox;
      const lw = lb.x1 - lb.x0;
      const lh = lb.y1 - lb.y0;
      const near = dilate(it.lowMask, lw, lh, 1);
      const hb = clampBox({ x0: Math.floor(lb.x0 * sc), y0: Math.floor(lb.y0 * sc), x1: Math.ceil(lb.x1 * sc), y1: Math.ceil(lb.y1 * sc) }, img.w, img.h);
      const { mask: cm, w: hw, h: hh } = colorMask(img, hb, colors, tol);
      for (let y = 0; y < hh; y++)
        for (let x = 0; x < hw; x++) {
          const lx = Math.min(lw - 1, Math.floor((x + hb.x0) / sc) - lb.x0);
          const ly = Math.min(lh - 1, Math.floor((y + hb.y0) / sc) - lb.y0);
          if (lx < 0 || ly < 0 || !near[ly * lw + lx]) cm[y * hw + x] = 0;
        }
      it.boxes.forEach((b, i) => {
        const bx: Box = {
          x0: Math.max(0, Math.floor(b.x0 * sc) - 1),
          y0: Math.max(0, Math.floor(b.y0 * sc) - 1),
          x1: Math.min(hw, Math.ceil(b.x1 * sc) + 1),
          y1: Math.min(hh, Math.ceil(b.y1 * sc) + 1),
        };
        if (bx.x1 > bx.x0 && bx.y1 > bx.y0) out.push({ mask: cm, w: hw, box: bx, text: it.texts[i] });
      });
    }
    return out.length ? { words: out, scale } : null;
  } catch (e) {
    console.warn('Sem recortes em alta resolução', e);
    return null;
  } finally {
    input.dispose();
  }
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
  opts: { cloud: boolean; gemini?: boolean; deep?: boolean; fontName?: string; transcript?: Promise<TimedWord[] | null>; onProgress?: (msg: string, frac?: number) => void } = { cloud: true },
): Promise<AnalysisResult> {
  const notes: string[] = [];
  const frames = preview.frames;
  if (!frames.length) throw new MediaError('Não foi possível ler frames deste vídeo.');
  const imgs = await Promise.all(frames.map((f) => loadImg(f.dataUrl)));

  // ---------- 1. Onde está a legenda e o que diz ----------
  let vision: VisionAnalysis = {};
  let gem: GeminiAnalysis | null = null;
  let usedVision = false;
  const obs: CaptionObs[] = [];
  const transcriptP = opts.transcript ?? Promise.resolve(null);
  let detColors: RGB[] = [[255, 255, 255]];
  const say = opts.onProgress ?? (() => undefined);

  // 1a. Deteção local SEMPRE: dá as caixas exatas das letras (a IA só descreve, não posiciona).
  onStep('detect');
  const all = frames.map((f, i) => ({ img: imgs[i], t: f.t }));
  let det: DetectResult;
  if (manual) {
    const others = frames.map((_, i) => i).filter((i) => i !== manual.frameIndex);
    const [x0, y0, x1, y1] = manual.box;
    const padY = (y1 - y0) * 0.6;
    det = await detectCaptions(all, {
      region: [Math.max(0, x0 - 0.15), Math.max(0, y0 - padY), Math.min(1, x1 + 0.15), Math.min(1, y1 + padY)],
      frameIdx: [manual.frameIndex, ...others.slice(0, 6)],
      transcript: (await transcriptP) ?? undefined,
    });
    if (!det.captions.length) throw new MediaError('Não encontrei texto na zona marcada. Desenha a caixa um pouco maior, à volta da legenda.');
  } else {
    det = await detectCaptions(all, { frameIdx: pickIndices(frames.length, Math.min(frames.length, 16)), transcript: (await transcriptP) ?? undefined });
  }

  // 1b. Gemini (grátis): vê o vídeo e os recortes nítidos das legendas → texto exato, fontes, animação.
  if (opts.gemini) {
    onStep('ai');
    try {
      say('A preparar um excerto do vídeo para a IA…');
      const caps = det.captions.slice(0, 4);
      const crops = await Promise.all(caps.map((c) => cropBlob(imgs[c.frameIdx], c.box)));
      if (crops.length < 2) for (const k of pickIndices(frames.length, 3 - crops.length)) crops.push(await (await fetch(frames[k].dataUrl)).blob());
      const clip = await makeClip(file, preview.duration);
      say('A IA está a ver o vídeo…');
      const r = await callGemini(clip, crops);
      gem = r.analysis;
      usedVision = true;
      applyAiText(det, caps.length, gem, imgs);
    } catch (e) {
      console.warn('Gemini indisponível', e);
      say('A IA do Google não respondeu; continuo com a análise local.');
    }
  }
  // 1c. Sem Gemini: Groq (uma imagem) só para pistas de estilo e, se a deteção local falhou, para a zona.
  let groqBoxes: { idx: number; box: Box; lines: string[]; highlighted: string | null }[] = [];
  if (!gem && opts.cloud && !manual) {
    onStep('vision');
    const pick = pickIndices(frames.length, 3);
    try {
      const strip = await composeStrip(pick.map((i) => frames[i].dataUrl), 300);
      vision = await callVision([strip], pick.length);
      usedVision = true;
      (vision.frames ?? []).forEach((f, k) => {
        const nb = normBox(f.box);
        const lines = (f.lines ?? []).map((l) => String(l).trim()).filter(Boolean);
        if (!f.hasCaption || !nb || !lines.length || k >= pick.length) return;
        const img = imgs[pick[k]];
        groqBoxes.push({ idx: pick[k], box: clampBox(padBox({ x0: nb[0] * img.w, y0: nb[1] * img.h, x1: nb[2] * img.w, y1: nb[3] * img.h }, img.w * 0.03, img.h * 0.015), img.w, img.h), lines, highlighted: f.highlightedWord ?? null });
      });
    } catch (e) {
      console.warn('Visão (Groq) indisponível', e);
      vision = {};
    }
  }

  if (import.meta.env.DEV) console.log('DETECT', JSON.stringify({ colors: det.colors, main: det.mainColor, hl: det.highlightIdx, caps: det.captions.map((c) => ({ f: c.frameIdx, m: c.marked, ci: c.lines.map((l) => l.words.map((w) => `${w.colorIdx}:${(w.colorShare ?? 1).toFixed(2)}`)), lb: c.lines.map((l) => [l.box.x0, l.box.x1]) })) }));
  // Palavra noutra cor (mesma fonte): sem a IA a dizer que é karaoke, é uma palavra-chave colorida.
  const colorKeyword = det.highlightIdx >= 0 && gem?.highlight?.type !== 'color' && vision.highlight?.type !== 'color';
  if (colorKeyword) {
    for (const c of det.captions) {
      // A cor decide: palavras-chave são as da outra cor (o tamanho é igual).
      for (const l of c.lines) for (const w of l.words) w.emph = w.colorIdx === det.highlightIdx;
      c.marked = c.lines.map((l) => l.words.map((w) => (w.emph ? `*${w.text}*` : w.text)).join(' '));
      c.highlighted = null;
    }
  }
  // Qualidade da leitura de cada legenda: fica com as bem lidas (se houver várias).
  const quality = (c: DetectedCaption) => {
    const ws = c.lines.flatMap((l) => l.words);
    return ws.length ? ws.filter((w) => w.sure).length / ws.length : 0;
  };
  if (det.captions.filter((c) => quality(c) >= 0.5).length >= 2) det.captions = det.captions.filter((c) => quality(c) >= 0.5);
  if (det.captions.length) {
    detColors = det.colors;
    for (const c of det.captions) {
      const img = imgs[c.frameIdx];
      obs.push({ frameIdx: c.frameIdx, img, box: clampBox(padBox(c.box, img.w * 0.02, img.h * 0.012), img.w, img.h), lines: c.marked, highlighted: c.highlighted, det: c });
    }
    const letters = det.captions.flatMap((c) => c.marked).join(' ').replace(/[^\p{L}]/gu, '');
    const fromPixels: VisionAnalysis = {
      found: true,
      textColor: rgbToHex(det.colors[det.mainColor] ?? [255, 255, 255]),
      highlight: det.highlightColor && !colorKeyword ? { type: 'color', color: rgbToHex(det.highlightColor) } : { type: 'none' },
      emphasis: { present: det.captions.some((c) => c.marked.some((l) => l.includes('*'))), ...(colorKeyword && det.highlightColor ? { color: rgbToHex(det.highlightColor) } : {}) },
      // O OCR troca às vezes maiúsculas/minúsculas: conta a proporção de maiúsculas lidas.
      uppercase: letters.length > 6 && [...letters].filter((ch) => ch !== ch.toLocaleLowerCase()).length / letters.length > 0.7,
    };
    // Pistas da IA têm prioridade sobre as dos píxeis (que só servem de recurso).
    vision = { ...fromPixels, ...stripBoxes(vision), emphasis: { ...fromPixels.emphasis, ...(vision.emphasis ?? {}) } };
  } else if (groqBoxes.length) {
    // A deteção local não viu nada: aceita a zona da IA, mas só se lá houver mesmo letras.
    for (const g of groqBoxes) {
      const img = imgs[g.idx];
      const m = thinTextMask(img, g.box);
      let ink = 0;
      for (let k = 0; k < m.mask.length; k++) ink += m.mask[k];
      if (ink / m.mask.length > 0.02) obs.push({ frameIdx: g.idx, img, box: g.box, lines: g.lines, highlighted: g.highlighted });
    }
  }
  if (gem) vision = { ...vision, ...fromGemini(gem), emphasis: { ...(vision.emphasis ?? {}), ...fromGemini(gem).emphasis } };
  if (!obs.length) throw new MediaError('Não encontrei legendas neste vídeo. Marca a zona da legenda num frame.');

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
  const blockCenters: { x: number; y: number; top?: number; bot?: number; n?: number }[] = [];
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
      // Letras completas: a máscara da deteção (top-hat) perde às vezes junções finas ou o
      // miolo de letras grossas; junta os píxeis da cor exata do texto colados às letras.
      {
        const near = dilate(crop, w, h, 2);
        const { mask: cm } = colorMask(o.img, o.box, glyphColors, 72);
        for (let i = 0; i < crop.length; i++) if (cm[i] && near[i]) crop[i] = 1;
      }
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
        blockCenters.push({ x: (o.box.x0 + (left + right) / 2) / o.img.w, y: (o.box.y0 + (top + bot) / 2) / o.img.h, top: (o.box.y0 + top) / o.img.h, bot: (o.box.y0 + bot) / o.img.h, n: lineBoxes.length });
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
  // Alvos diferentes (a mesma frase em dois fotogramas pesaria a dobrar).
  const seenText = new Set<string>();
  const bestMain = mainTargets
    .slice()
    .sort((a, b) => b.text.length - a.text.length)
    .filter((t) => (seenText.has(t.text.toLowerCase()) ? false : (seenText.add(t.text.toLowerCase()), true)))
    .slice(0, 8);
  // Fonte monoespaçada? (mesma largura por letra em todas as palavras com texto conhecido)
  const pitchWords = lineObs.flatMap((l) =>
    l.wordBoxes
      ? l.words.map((wd, i) => ({ text: wd.text, width: l.wordBoxes![i].x1 - l.wordBoxes![i].x0, height: l.box.y1 - l.box.y0, ok: !!wd.sure && !wd.emph })).filter((x) => x.ok)
      : [],
  );
  const mono = looksMonospace(pitchWords);
  if (mono) notes.push('As letras têm todas a mesma largura: procurei em fontes de máquina de escrever / monoespaçadas.');
  onStep('font');
  if (import.meta.env.DEV) {
    console.log('TARGETS', JSON.stringify(bestMain.map((t) => [t.text, t.box])));
    (globalThis as unknown as { __tg?: unknown }).__tg = bestMain;
  }
  const idMain = bestMain.length
    ? await identifyFont(bestMain, {
        italic: italicMain,
        guesses: vision.fontGuesses ?? [],
        category: mono ? 'mono' : vision.fontCategory,
        weightHint: vision.fontWeight,
        monospace: mono,
        deep: opts.deep,
        onProgress: say,
      })
    : { candidates: [], classifier: [], tested: 0 };
  let fonts = idMain.candidates;
  let top = fonts[0];
  if (!top) throw new MediaError('Não foi possível identificar a fonte.');
  let exactFont = isExactMatch(fonts);
  let createdFont: string | null = null;

  // Palavras para desenhar uma fonte: em alta resolução, se possível.
  const glyphWords = async (pick: (wd: { text: string; emph: boolean; sure?: boolean }) => boolean, colors: RGB[]) => {
    const low = lineObs.flatMap((l) =>
      l.wordBoxes ? l.words.map((wd, i) => ({ mask: l.mask, w: l.w, box: l.wordBoxes![i], text: wd.text, ok: pick(wd) })).filter((x) => x.ok && x.text) : [],
    );
    const items = lineObs
      .filter((l) => l.wordBoxes && obs[l.obsIdx].det)
      .map((l) => {
        const o = obs[l.obsIdx];
        const idx = l.words.map((wd, i) => (pick(wd) && wd.text ? i : -1)).filter((i) => i >= 0);
        return { frameT: frames[o.frameIdx].t, lowW: o.img.w, lowMask: l.mask, lowBox: o.box, boxes: idx.map((i) => l.wordBoxes![i]), texts: idx.map((i) => l.words[i].text) };
      })
      .filter((x) => x.boxes.length);
    const hi = await hiResWords(file, items, colors, 70);
    if (import.meta.env.DEV) console.log('GLYPHWORDS', low.length, hi?.words.length, hi?.scale);
    return hi && hi.words.length >= low.length * 0.8 ? { words: hi.words, scale: hi.scale } : { words: low, scale: 1 };
  };

  // A fonte não existe no Google Fonts: cria-a a partir das letras do vídeo.
  // Tenta criar a fonte também quando a «igual» encontrada é só razoável (< 78%): a criada só
  // ganha se for claramente melhor (mais margem quando a real já parecia igual).
  const realWasExact = exactFont;
  if (!exactFont || top.score < 0.78) {
    onStep('glyphs');
    try {
      say(exactFont ? 'A comparar com uma fonte criada a partir das letras do vídeo…' : 'Não encontrei esta fonte em nenhuma biblioteca: a criar uma fonte a partir das letras do vídeo…');
      const gw = await glyphWords((wd) => !!wd.sure && !wd.emph, [textRgb]);
      const words = gw.words;
      const gapsPx = lineObs.flatMap((l) => (l.wordBoxes ? l.wordBoxes.slice(1).map((b, i) => b.x0 - l.wordBoxes![i].x1).filter((g) => g > 0) : []));
      const family = `${(opts.fontName || 'Fonte do vídeo').slice(0, 28)} (vídeo)`;
      const built = await buildFontFromVideo(words, { family, mono, wordGapPx: gapsPx.length ? median(gapsPx) * gw.scale : undefined, fallback: { family: top.family, weight: top.weight, italic: top.italic }, onProgress: say });
      if (built) {
        const def = await saveCustomFont({ family, data: built.data, weight: 400, italic: false, category: findFont(top.family)?.category ?? 'display', createdAt: Date.now(), fallback: top.family, chars: built.chars });
        const mine = await matchFont(bestMain, { italic: null, guesses: [], pool: [def], shortlist: 4 });
        if (mine[0]) {
          fonts = [mine[0], ...fonts];
          // A fonte criada foi feita com estas mesmas letras, por isso parte com uma pequena
          // vantagem: só ganha a uma fonte real (que não é igual) se for claramente melhor.
          const need = top.score + (realWasExact ? 0.06 : 0.02);
          // Com poucas letras a fonte criada seria quase toda a de reserva: não vale a pena.
          if (mine[0].score > need && mine[0].score >= 0.5 && built.chars.length >= 12) {
            top = mine[0];
            exactFont = top.score >= GOOD_SCORE * 0.85;
            createdFont = family;
            notes.push(`Esta fonte não existe nas bibliotecas grátis (Google, Fontsource, Fontshare): criei "${family}" com ${built.chars.length} letras do vídeo (as outras vêm de ${fonts[1]?.family ?? 'uma fonte parecida'}). Fica guardada no navegador.`);
          }
        }
      }
    } catch (e) {
      console.warn('Não foi possível criar a fonte', e);
    }
  }
  if (!exactFont && !createdFont) notes.push(`Não encontrei a fonte exata (a mais parecida: ${top.family}, ${Math.round(top.score * 100)}%).`);

  // Palavra-chave só de outra cor (mesma fonte): não é preciso procurar outra fonte.
  const emphasisFonts = colorKeyword && emphTargets.length
    ? [top]
    : emphTargets.length
    ? (
        await identifyFont(emphTargets.slice(0, 5), {
          italic: vision.emphasis?.italic ?? null,
          guesses: vision.emphasis?.fontGuesses ?? [],
          category: vision.emphasis?.fontCategory,
          weightHint: vision.emphasis?.weight,
          deep: opts.deep,
          onProgress: (m, f) => say(`Palavras-chave: ${m}`, f),
        })
      ).candidates
    : [];
  let topE: FontCandidate | undefined = emphasisFonts[0];

  // A fonte das palavras-chave também não existe em nenhuma biblioteca: cria-a das palavras-chave.
  let createdEmph: string | null = null;
  const emphExact = isExactMatch(emphasisFonts);
  if (topE && !colorKeyword && emphTargets.length && (!emphExact || topE.score < 0.78)) {
    try {
      say('Palavras-chave: fonte não encontrada, a criar uma a partir das letras do vídeo…');
      const ewords = (await glyphWords((wd) => !!wd.sure && !!wd.emph, [emphRgb ?? hlRgb ?? textRgb])).words;
      const family = `${(opts.fontName || 'Fonte do vídeo').slice(0, 22)} destaque (vídeo)`;
      const built = await buildFontFromVideo(ewords, { family, mono: false, fallback: { family: topE.family, weight: topE.weight, italic: topE.italic }, onProgress: say });
      if (built && built.chars.length >= 12) {
        const def = await saveCustomFont({ family, data: built.data, weight: 400, italic: false, category: findFont(topE.family)?.category ?? 'display', createdAt: Date.now(), fallback: topE.family, chars: built.chars });
        const mine = await matchFont(emphTargets.slice(0, 5), { italic: null, guesses: [], pool: [def], shortlist: 4 });
        if (import.meta.env.DEV) console.log('EMPHCREATE', built.chars, mine[0]?.score, topE.family, topE.score, emphExact);
        if (mine[0] && mine[0].score > topE.score + (emphExact ? 0.06 : 0.02) && mine[0].score >= 0.5) {
          emphasisFonts.unshift(mine[0]);
          topE = mine[0];
          createdEmph = family;
          notes.push(`A fonte das palavras-chave também não existe nas bibliotecas grátis: criei "${family}" com ${built.chars.length} letras do vídeo.`);
        }
      }
    } catch (e) {
      console.warn('Não foi possível criar a fonte das palavras-chave', e);
    }
  }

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
      if (emphRgb) {
        // Mesmo tipo de letra mas noutra cor: palavra-chave só por cor.
        topE = { ...top };
        emphasisScale = 1;
      } else {
        topE = undefined;
        emphasisScale = 1;
      }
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
  if (import.meta.env.DEV) console.log('BLOCKS', JSON.stringify(blockCenters.map((b) => [b.n, round(b.top ?? 0, 3), round(b.y, 3), round(b.bot ?? 0, 3)])));
  // Âncora vertical: com legendas de 1 e de 2+ linhas, vê o que fica fixo — o topo (o bloco
  // cresce para baixo), o centro ou a base.
  let anchorY: 'center' | 'top' | 'bottom' = 'center';
  let anchorPos: number | null = null;
  {
    const bc = blockCenters.filter((b) => b.top !== undefined && b.bot !== undefined && b.n);
    if (new Set(bc.map((b) => (b.n! >= 2 ? 2 : 1))).size >= 2) {
      // Compara legendas de 1 linha com as de 2+: o que não se mexe é a âncora.
      const one = bc.filter((b) => b.n === 1);
      const many = bc.filter((b) => b.n! >= 2);
      const d = (f: (b: (typeof bc)[number]) => number) => Math.abs(median(one.map(f)) - median(many.map(f)));
      const dTop = d((b) => b.top!);
      const dMid = d((b) => b.y);
      const dBot = d((b) => b.bot!);
      if (import.meta.env.DEV) console.log('ANCHOR', round(dTop, 4), round(dMid, 4), round(dBot, 4));
      if (dMid > 0.006) {
        if (dTop < dMid * 0.5 && dTop <= dBot) {
          anchorY = 'top';
          anchorPos = median(bc.map((b) => b.top!));
        } else if (dBot < dMid * 0.5 && dBot < dTop) {
          anchorY = 'bottom';
          anchorPos = median(bc.map((b) => b.bot!));
        }
      }
    }
  }
  const centerY = blockCenters.length ? median(blockCenters.map((c) => c.y)) : (gem?.layout?.centerY ?? 0.7);
  const centerX = blockCenters.length ? median(blockCenters.map((c) => c.x)) : 0.5;
  const bandH = Math.max(fontSize * Math.max(2, emphasisScale) * 3, 0.12);
  let motion = null as ReturnType<typeof analyseMotion> | null;
  try {
    const seq = await sampleSequence(file, preview.duration, 5, 20, 360);
    motion = analyseMotion(seq, { y0: centerY - bandH / 2, y1: centerY + bandH / 2 }, glyphColors, TOL, obs.some((o) => o.det) ? (img, box) => thinTextMask(img, box, detColors) : undefined);
  } catch (e) {
    console.warn('Análise de movimento falhou', e);
  }
  const PAGE_ANIMS = ['none', 'pop', 'fade', 'slide', 'bounce'] as const;
  const WORD_ANIMS = ['none', 'reveal', 'fade', 'rise', 'pop'] as const;
  const gPage = PAGE_ANIMS.find((a) => a === gem?.animation?.page);
  const gWord = WORD_ANIMS.find((a) => a === gem?.animation?.word);
  if ((!motion || motion.events < 2) && !gPage) notes.push('Poucas mudanças de legenda observadas; a animação é uma estimativa.');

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

  // Entrelinha medida: distância entre as linhas de base de linhas seguidas (base ≈ mediana
  // do fundo das palavras, já que a maioria não tem descendentes).
  const pitches: number[] = [];
  for (const o of obs) {
    const ls = o.det?.lines ?? [];
    for (let i = 1; i < ls.length; i++) {
      const a = ls[i - 1].words;
      const b = ls[i].words;
      if (!a.length || !b.length || (emphasisScale > 1.15 && (a.some((w) => w.emph) || b.some((w) => w.emph)))) continue;
      const pitch = median(b.map((w) => w.box.y1)) - median(a.map((w) => w.box.y1));
      if (pitch > 0) pitches.push(pitch / fontPx0);
    }
  }
  const measuredLH = pitches.length ? clamp(median(pitches), 0.85, 2.2) : null;
  if (import.meta.env.DEV) console.log('LINEHEIGHT', JSON.stringify(pitches.map((x) => round(x, 2))));

  // Sombra "dura" (cópia da letra deslocada, sem desfoque, muitas vezes colorida): procura o
  // deslocamento em que, ao lado das letras, aparece sempre a mesma cor.
  if (import.meta.env.DEV) console.log('STROKEW', strokeWidth);
  const hard = strokeWidth === 0 ? detectHardShadow(obs, textRgb) : null;
  if (import.meta.env.DEV) console.log('HARDSHADOW', JSON.stringify(hard));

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
    ...(hard
      ? { shadowOpacity: 1, shadowColor: rgbToHex(hard.color), shadowBlur: 0.02, shadowOffsetX: round(hard.dx / fontPx0, 3), shadowOffsetY: round(hard.dy / fontPx0, 3) }
      : {
          shadowOpacity: shadowPresent ? (vision.shadow?.soft === false ? 0.7 : 0.4) : 0,
          shadowColor: rgbToHex(hexToRgb(vision.shadow?.color ?? '') ?? [0, 0, 0]),
          shadowBlur: vision.shadow?.soft === false ? 0.05 : 0.4,
          shadowOffsetY: vision.shadow?.soft === false ? 0.08 : 0.03,
        }),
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
    lineHeight: round(measuredLH ?? (maxLines > 1 && hasEmphasis ? 1.3 : 1.12), 3),
    maxWords,
    maxLines,
    maxWidth: round(clamp(maxLineFrac + 0.08, 0.45, 0.92), 3),
    positionY: round(clamp(anchorPos ?? centerY, 0.05, 0.95), 3),
    anchorY,
    positionX: round(clamp(centerX, 0.2, 0.8), 3),
    pageAnimation: gPage ?? (progressive ? 'none' : (motion?.pageAnimation ?? 'pop')),
    wordAnimation: gWord ?? (maxWords > 1 && progressive ? (motion?.wordAnimation === 'reveal' && !vision.partialWords ? 'reveal' : 'fade') : 'none'),
  });
  if (Math.abs(style.positionX - 0.5) < 0.04) style.positionX = 0.5;

  // Frame de referência: o mais bem lido (e, entre esses, o com mais texto).
  const q = (o: CaptionObs) => (o.det ? o.det.lines.flatMap((l) => l.words).filter((w) => w.sure).length / Math.max(1, o.det.lines.flatMap((l) => l.words).length) : 1);
  const refObs = obs.slice().sort((a, b) => q(b) - q(a) || b.lines.join(' ').length - a.lines.join(' ').length)[0];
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
    exactFont,
    createdFont: createdFont ?? createdEmph,
    engine: gem ? 'gemini' : usedVision ? 'groq' : 'local',
    fontsTested: idMain.tested,
    glyphSource: lineObs.flatMap((l) =>
      l.wordBoxes ? l.words.map((wd, i) => ({ mask: l.mask, w: l.w, box: l.wordBoxes![i], text: wd.text, emph: wd.emph, sure: !!wd.sure })).filter((g) => g.sure).map(({ sure: _s, ...g }) => (void _s, g)) : [],
    ),
  };
}

/** Recorte nítido (JPEG) da zona da legenda, para a IA ler o texto. */
async function cropBlob(img: Img, b: Box): Promise<Blob> {
  const padX = (b.x1 - b.x0) * 0.25 + 20;
  const padY = (b.y1 - b.y0) * 0.5 + 16;
  const x0 = Math.max(0, Math.floor(b.x0 - padX));
  const y0 = Math.max(0, Math.floor(b.y0 - padY));
  const x1 = Math.min(img.w, Math.ceil(b.x1 + padX));
  const y1 = Math.min(img.h, Math.ceil(b.y1 + padY));
  const src = new OffscreenCanvas(img.w, img.h);
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
  const k = Math.min(3, Math.max(1, 900 / (x1 - x0)));
  const c = new OffscreenCanvas(Math.round((x1 - x0) * k), Math.round((y1 - y0) * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
}

function stripBoxes(v: VisionAnalysis): VisionAnalysis {
  const { frames: _f, ...rest } = v;
  void _f;
  return rest;
}

/** Converte a resposta do Gemini para as pistas usadas pela análise. */
function fromGemini(g: GeminiAnalysis): VisionAnalysis {
  const v: VisionAnalysis = {};
  const f = g.font ?? {};
  if (f.category) v.fontCategory = f.category;
  v.fontGuesses = [f.family, ...(f.alternatives ?? [])].filter((x): x is string => typeof x === 'string' && !!x);
  if (typeof f.weight === 'number') v.fontWeight = f.weight;
  if (typeof f.italic === 'boolean') v.italic = f.italic;
  if (typeof f.uppercase === 'boolean') v.uppercase = f.uppercase;
  if (g.textColor) v.textColor = g.textColor;
  if (g.stroke) v.stroke = g.stroke;
  if (g.shadow) v.shadow = g.shadow;
  if (g.highlight) v.highlight = g.highlight;
  if (g.lineBackground) v.lineBackground = g.lineBackground;
  const e = g.emphasis ?? {};
  v.emphasis = {
    present: e.present,
    fontCategory: e.category,
    fontGuesses: [e.family, ...(e.alternatives ?? [])].filter((x): x is string => typeof x === 'string' && !!x),
    italic: e.italic,
    weight: e.weight,
    sizeRatio: e.sizeRatio,
    color: e.color,
  };
  if (g.layout?.align) v.align = g.layout.align;
  if (g.layout?.maxLines) v.maxLines = g.layout.maxLines;
  if (g.layout?.maxWordsVisible) v.maxWordsVisible = g.layout.maxWordsVisible;
  if (typeof g.punctuation === 'boolean') v.punctuation = g.punctuation;
  if (typeof g.animation?.wordsAppearOneByOne === 'boolean') v.partialWords = g.animation.wordsAppearOneByOne;
  return v;
}

/**
 * Troca o texto lido por OCR pelo texto lido pela IA (muito mais fiável), recortando de novo as
 * palavras da linha quando o número de palavras não bate certo.
 */
function applyAiText(det: DetectResult, n: number, g: GeminiAnalysis, imgs: Img[]) {
  for (let i = 0; i < n; i++) {
    const c = det.captions[i];
    const ai = g.images?.[i];
    const lines = (ai?.lines ?? []).map((l) => String(l).trim()).filter(Boolean);
    if (!c || !ai?.hasCaption || !lines.length) continue;
    const aiWords = lines.map((l) => l.split(/\s+/).filter(Boolean));
    const detCount = c.lines.reduce((k, l) => k + l.words.length, 0);
    const flat = aiWords.flat();
    if (flat.length === detCount) {
      let k = 0;
      for (const l of c.lines)
        for (const w of l.words) {
          const t = flat[k++];
          w.emph = /\*/.test(t);
          w.text = t.replace(/\*/g, '');
          w.sure = true;
        }
    } else if (aiWords.length === c.lines.length) {
      // Mesmas linhas, palavras diferentes: volta a dividir cada linha pelo número certo de palavras.
      c.lines.forEach((l, li) => {
        const want = aiWords[li];
        const boxes = splitWords(c.mask, imgs[c.frameIdx].w, l.box, want.length);
        if (!boxes) return;
        l.words = boxes.map((b, k) => ({ box: b, text: want[k].replace(/\*/g, ''), emph: /\*/.test(want[k]), colorIdx: 0, sure: true }));
      });
    } else continue;
    c.marked = c.lines.map((l) => l.words.map((w) => (w.emph ? `*${w.text}*` : w.text)).join(' '));
    if (ai.highlightedWord) c.highlighted = ai.highlightedWord;
  }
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
