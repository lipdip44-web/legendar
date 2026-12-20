/**
 * Deteção local (sem IA) das legendas num frame:
 *  1. escolhe as cores prováveis do texto (branco + a cor saturada mais forte);
 *  2. encontra componentes (≈ letras), agrupa-os em linhas e em palavras;
 *  3. escolhe o bloco que parece legenda (centrado, várias palavras, a mudar entre frames);
 *  4. lê o texto com OCR e, se houver, corrige-o com a transcrição do áudio;
 *  5. marca como palavra-chave as palavras claramente maiores que as outras.
 */
import { colorDist, kmeans, luminance, saturation, type RGB } from './colors';
import { ocrImage, type OcrWord } from './ocr';
import { readLine } from './ppocr';
import { components, type Box, type Component, type Img } from './raster';

export interface DetectedWord {
  box: Box; // píxeis do frame
  text: string;
  emph: boolean;
  colorIdx: number;
  /** fração dos píxeis da palavra com essa cor */
  colorShare?: number;
  /** texto fiável (OCR muito confiante ou confirmado pelo áudio) — só estes servem para a fonte */
  sure: boolean;
}
export interface DetectedLine {
  box: Box;
  words: DetectedWord[];
}
export interface DetectedCaption {
  frameIdx: number;
  box: Box;
  lines: DetectedLine[];
  /** texto por linha, com *asteriscos* nas palavras-chave (formato usado pela análise) */
  marked: string[];
  highlighted: string | null;
  /** máscara das letras (frame inteiro, 1 = texto) */
  mask: Uint8Array;
}
export interface DetectResult {
  captions: DetectedCaption[];
  colors: RGB[];
  /** índice em colors da cor principal do texto */
  mainColor: number;
  /** cor de destaque (palavra ativa), se houver */
  highlightColor: RGB | null;
  /** índice (em colors) da cor de destaque, ou -1 */
  highlightIdx: number;
  /** maiúsculas, medido pela forma das letras (altura-x ≈ altura total) */
  uppercase?: boolean;
}

export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

/** Tamanhos da janela do top-hat (pixels a 720 de largura): texto normal e texto muito grosso. */
const TOPHAT_K = [15, 29];

/**
 * Cores candidatas a texto: branco sempre; mais as cores vivas que aparecem em traços finos
 * e contrastados (letras), em vários frames. Zonas grandes da mesma cor (cenouras, paredes,
 * pão) quase não contam, porque não são "finas".
 */
export function textColorCandidates(imgs: Img[], band?: [number, number]): RGB[] {
  const vivid: RGB[] = [];
  const [b0, b1] = band ?? [0.1, 0.92];
  for (const img of imgs) {
    const f = Math.max(1, Math.round(img.w / 360));
    const sw = Math.floor(img.w / f);
    const y0 = Math.floor((b0 * img.h) / f);
    const y1 = Math.ceil((b1 * img.h) / f);
    const sh = Math.max(1, y1 - y0);
    const V = new Uint8Array(sw * sh);
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < sw; x++) {
        const i = ((y + y0) * f * img.w + x * f) * 4;
        V[y * sw + x] = Math.max(img.data[i], img.data[i + 1], img.data[i + 2]);
      }
    const opened = slide(slide(V, sw, sh, 7, false), sw, sh, 7, true);
    for (let y = 0; y < sh; y++)
      for (let x = 0; x < sw; x++) {
        const q = y * sw + x;
        if (V[q] - opened[q] < 35) continue;
        const i = ((y + y0) * f * img.w + x * f) * 4;
        const p: RGB = [img.data[i], img.data[i + 1], img.data[i + 2]];
        if (Math.max(...p) > 190 && saturation(p) > 0.45) vivid.push(p);
      }
  }
  const out: RGB[] = [[255, 255, 255]];
  if (vivid.length > imgs.length * (band ? 25 : 60)) {
    for (const c of kmeans(vivid, 4)) {
      if (out.length >= 4) break;
      const col = c.color.map(Math.round) as RGB;
      if (c.count > vivid.length * 0.12 && Math.max(...col) > 185 && saturation(col) > 0.45 && !out.some((o) => colorDist(o, col) < 40)) out.push(col);
    }
  }
  return out;
}

/** Mínimo/máximo deslizante 1D (van Herk / Gil-Werman): custo constante por pixel. */
function slide1(src: Uint8Array, dst: Uint8Array, n: number, stride: number, off: number, k: number, max: boolean, f: Uint8Array, b: Uint8Array) {
  const r = k >> 1;
  for (let s0 = 0; s0 < n; s0 += k) {
    const e = Math.min(n, s0 + k);
    f[s0] = src[off + s0 * stride];
    for (let q = s0 + 1; q < e; q++) {
      const v = src[off + q * stride];
      f[q] = max ? (v > f[q - 1] ? v : f[q - 1]) : v < f[q - 1] ? v : f[q - 1];
    }
    b[e - 1] = src[off + (e - 1) * stride];
    for (let q = e - 2; q >= s0; q--) {
      const v = src[off + q * stride];
      b[q] = max ? (v > b[q + 1] ? v : b[q + 1]) : v < b[q + 1] ? v : b[q + 1];
    }
  }
  for (let q = 0; q < n; q++) {
    const a = Math.max(0, q - r);
    const z = Math.min(n - 1, q + r);
    const u = b[a];
    const v = f[z];
    dst[off + q * stride] = max ? (u > v ? u : v) : u < v ? u : v;
  }
}

/** Erosão/dilatação k×k separável. */
function slide(src: Uint8Array, w: number, h: number, k: number, max: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const f = new Uint8Array(Math.max(w, h));
  const b = new Uint8Array(Math.max(w, h));
  for (let y = 0; y < h; y++) slide1(src, tmp, w, 1, y * w, k, max, f, b);
  for (let x = 0; x < w; x++) slide1(tmp, out, h, w, x, k, max, f, b);
  return out;
}

interface TextMask {
  mask: Uint8Array;
  idx: Uint8Array;
  /** Intensidade de tinta 0..255 (para a imagem do OCR) */
  ink: Uint8Array;
}

/**
 * Máscara de texto por "top-hat" morfológico: fica só o que é claro E fino (traços de
 * letras); zonas claras grandes (roupa branca, céu, luz) desaparecem.
 * Mais as cores vivas candidatas (texto amarelo, verde, …).
 */
export function textMask(img: Img, colors: RGB[], region: Box, k: number): TextMask {
  const W = img.w;
  const rw = region.x1 - region.x0;
  const rh = region.y1 - region.y0;
  const g = new Uint8Array(rw * rh);
  const chroma = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const i = ((y + region.y0) * W + x + region.x0) * 4;
      const r = img.data[i];
      const gg = img.data[i + 1];
      const b = img.data[i + 2];
      const mn = Math.min(r, gg, b);
      g[y * rw + x] = mn;
      chroma[y * rw + x] = Math.max(r, gg, b) - mn;
    }
  const opened = slide(slide(g, rw, rh, k, false), rw, rh, k, true);
  const mask = new Uint8Array(img.w * img.h);
  const idx = new Uint8Array(img.w * img.h);
  const ink = new Uint8Array(img.w * img.h);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const q = y * rw + x;
      const i = (y + region.y0) * W + x + region.x0;
      const th = g[q] - opened[q];
      if (g[q] > 175 && chroma[q] < 48 && th > 12) {
        const v = Math.min(1, (th - 12) / 40) * Math.min(1, (g[q] - 175) / 45);
        ink[i] = Math.round(255 * v);
        if (g[q] > 200 && th > 30) mask[i] = 1;
      }
    }
  // Texto colorido: pixels da cor candidata, mas só os traços finos (o mesmo top-hat, em binário),
  // para que uma zona grande da mesma cor (pão dourado, parede) não engula as letras.
  for (let c = 1; c < colors.length; c++) {
    const cm = new Uint8Array(rw * rh);
    const soft = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++) {
        const q = y * rw + x;
        const i = ((y + region.y0) * W + x + region.x0) * 4;
        const d = colorDist([img.data[i], img.data[i + 1], img.data[i + 2]], colors[c]);
        if (d < 60) cm[q] = 255;
        if (d < 90) soft[q] = Math.round(255 * Math.min(1, (90 - d) / 45));
      }
    const op = slide(slide(cm, rw, rh, k, false), rw, rh, k, true);
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++) {
        const q = y * rw + x;
        if (!soft[q] || op[q]) continue;
        const i = (y + region.y0) * W + x + region.x0;
        if (mask[i] && idx[i] === 0) continue;
        ink[i] = Math.max(ink[i], soft[q]);
        if (cm[q]) {
          mask[i] = 1;
          idx[i] = c;
        }
      }
  }
  return { mask, idx, ink };
}

interface Line {
  comps: Component[];
  box: Box;
  h: number;
}

function groupLines(comps: Component[], H: number, W: number): Line[] {
  const letters = comps.filter((c) => {
    const h = c.box.y1 - c.box.y0;
    const w = c.box.x1 - c.box.x0;
    return h >= H * 0.008 && h <= H * 0.16 && w <= W * 0.6 && c.area >= 10 && w <= h * 14;
  });
  letters.sort((a, b) => a.cy - b.cy);
  const lines: Line[] = [];
  // Compara cada letra com a faixa central da linha (mediana dos topos/bases), e não com a
  // caixa toda: uma palavra grande (ex.: itálico) não pode "puxar" a linha de baixo.
  const core = (l: Line) => {
    const t = median(l.comps.map((k) => k.box.y0));
    const b = median(l.comps.map((k) => k.box.y1));
    return { t, b };
  };
  for (const c of letters) {
    const h = c.box.y1 - c.box.y0;
    let best: Line | null = null;
    let bestOv = 0;
    for (const l of lines) {
      const k = core(l);
      const overlap = Math.min(k.b, c.box.y1) - Math.max(k.t, c.box.y0);
      const need = Math.min(h, k.b - k.t) * 0.5;
      if (overlap > need && overlap > bestOv) {
        best = l;
        bestOv = overlap;
      }
    }
    if (best) {
      best.comps.push(c);
      best.box = { x0: Math.min(best.box.x0, c.box.x0), y0: Math.min(best.box.y0, c.box.y0), x1: Math.max(best.box.x1, c.box.x1), y1: Math.max(best.box.y1, c.box.y1) };
      best.h = median(best.comps.map((k) => k.box.y1 - k.box.y0));
    } else lines.push({ comps: [c], box: { ...c.box }, h });
  }
  // Uma linha de texto tem várias letras alinhadas e é mais larga do que alta.
  // Parte cada linha nos espaços grandes: o texto fica junto; o ruído ao lado vai para outro segmento.
  const segs: Line[] = [];
  for (const l of lines) {
    const cs = l.comps.sort((a, b) => a.box.x0 - b.box.x0);
    const mh = median(cs.map((c) => c.box.y1 - c.box.y0));
    let cur: Component[] = [];
    let right = -1e9;
    const flush = () => {
      if (!cur.length) return;
      const box = { x0: Math.min(...cur.map((c) => c.box.x0)), y0: Math.min(...cur.map((c) => c.box.y0)), x1: Math.max(...cur.map((c) => c.box.x1)), y1: Math.max(...cur.map((c) => c.box.y1)) };
      segs.push({ comps: cur, box, h: median(cur.map((c) => c.box.y1 - c.box.y0)) });
      cur = [];
    };
    for (const c of cs) {
      if (cur.length && c.box.x0 - right > mh * 1.1) flush();
      cur.push(c);
      right = Math.max(right, c.box.x1);
    }
    flush();
  }
  const good = segs
    .filter((l) => {
      if (l.box.x1 - l.box.x0 < l.h * 1.6) return false;
      if (l.comps.length < 2) return l.box.x1 - l.box.x0 > l.h * 2.2;
      // Texto: letras de alturas parecidas, base alinhada e bem juntas na horizontal.
      // Ignora pontos minúsculos (pingos dos i, vírgulas) nas estatísticas.
      const areaMed = median(l.comps.map((c) => c.area));
      const big = l.comps.filter((c) => c.area > areaMed * 0.15);
      const hs = big.map((c) => c.box.y1 - c.box.y0);
      const mh = median(hs);
      const similar = hs.filter((h) => h > mh * 0.5 && h < mh * 2.2).length / hs.length;
      const bottoms = big.map((c) => c.box.y1);
      const mb = median(bottoms);
      const aligned = bottoms.filter((y) => Math.abs(y - mb) < mh * 0.35).length / bottoms.length;
      let covered = 0;
      let last = -1;
      for (const c of l.comps) {
        const a = Math.max(c.box.x0, last);
        if (c.box.x1 > a) covered += c.box.x1 - a;
        last = Math.max(last, c.box.x1);
      }
      const dense = covered / (l.box.x1 - l.box.x0);
      const ok = similar > 0.7 && aligned > 0.55 && dense > 0.5;
      if (import.meta.env.DEV && (globalThis as unknown as { __detDbg?: string[] }).__detDbg) (globalThis as unknown as { __detDbg: string[] }).__detDbg.push(`${ok ? 'OK' : 'NO'} [${l.box.x0},${l.box.y0},${l.box.x1},${l.box.y1}] n${l.comps.length} sim${similar.toFixed(2)} al${aligned.toFixed(2)} de${dense.toFixed(2)}`);
      return ok;
    });
  // Volta a juntar na mesma linha os segmentos bons (palavras) que estão lado a lado — só se
  // assentarem na mesma linha de base, com altura compatível e perto (o ruído do fundo não).
  const baseOf = (l: Line) => median(l.comps.filter((c) => c.area > 8).map((c) => c.box.y1));
  type Row = Line & { base: number; h0: number };
  // 1) faixas pela linha de base (as palavras maiores definem a faixa)
  const bands: { base: number; h0: number; segs: Line[] }[] = [];
  for (const sg of good.slice().sort((a, b) => b.comps.length - a.comps.length)) {
    const b = bands.find((x) => Math.abs(baseOf(sg) - x.base) < x.h0 * 0.42 && sg.h > x.h0 * 0.5 && sg.h < x.h0 * 2.6);
    if (b) b.segs.push(sg);
    else bands.push({ base: baseOf(sg), h0: sg.h, segs: [sg] });
  }
  // 2) dentro de cada faixa, da esquerda para a direita, corta onde o espaço é grande demais
  const rows: Row[] = [];
  for (const b of bands) {
    b.segs.sort((x, y) => x.box.x0 - y.box.x0);
    // Espaço máximo entre palavras: adaptado ao espaço típico desta linha (mono tem espaços largos).
    const gs = b.segs.slice(1).map((sg, k) => sg.box.x0 - b.segs[k].box.x1).filter((g) => g > 0);
    const thr = gs.length ? Math.min(b.h0 * 2.6, Math.max(b.h0 * 1.2, median(gs) * 2.2)) : b.h0 * 2.6;
    let cur: Row | null = null;
    const flush = () => {
      if (cur && cur.comps.length >= 2) rows.push(cur);
      cur = null;
    };
    for (const sg of b.segs) {
      if (cur && sg.box.x0 - (cur as Row).box.x1 < thr) {
        const r = cur as Row;
        r.comps.push(...sg.comps);
        r.box = { x0: Math.min(r.box.x0, sg.box.x0), y0: Math.min(r.box.y0, sg.box.y0), x1: Math.max(r.box.x1, sg.box.x1), y1: Math.max(r.box.y1, sg.box.y1) };
      } else {
        flush();
        cur = { comps: sg.comps.slice(), box: { ...sg.box }, h: sg.h, base: b.base, h0: b.h0 };
      }
    }
    flush();
  }
  for (const r of rows) r.h = median(r.comps.map((c) => c.box.y1 - c.box.y0));
  // Palavras de uma só letra ("é", "e", "a") ficam de fora do filtro: junta-as se estiverem
  // alinhadas com uma linha boa, mesmo ao lado.
  for (const sg of segs) {
    if (good.includes(sg) || sg.comps.length > 2) continue;
    const row = rows.find((r) => {
      const ov = Math.min(r.box.y1, sg.box.y1) - Math.max(r.box.y0, sg.box.y0);
      const gap = Math.max(sg.box.x0 - r.box.x1, r.box.x0 - sg.box.x1);
      const sh = sg.box.y1 - sg.box.y0;
      return ov > sh * 0.6 && sh < r.h0 * 2.2 && sh > r.h0 * 0.4 && gap < r.h0 * 2.5 && Math.abs(baseOf(sg) - r.base) < r.h0 * 0.6;
    });
    if (row) {
      row.comps.push(...sg.comps);
      row.box = { x0: Math.min(row.box.x0, sg.box.x0), y0: Math.min(row.box.y0, sg.box.y0), x1: Math.max(row.box.x1, sg.box.x1), y1: Math.max(row.box.y1, sg.box.y1) };
    }
  }
  for (const r of rows) r.comps.sort((a, b) => a.box.x0 - b.box.x0);
  return rows.map(({ comps, box, h }) => ({ comps, box, h }));
}

/** Separa uma linha em palavras pelos espaços entre letras. */
function splitLine(l: Line): Box[] {
  const words: Box[] = [];
  let cur: Box | null = null;
  const gapWord = Math.max(2, l.h * 0.2);
  for (const c of l.comps) {
    if (cur && c.box.x0 - cur.x1 > gapWord) {
      words.push(cur);
      cur = null;
    }
    cur = cur ? { x0: Math.min(cur.x0, c.box.x0), y0: Math.min(cur.y0, c.box.y0), x1: Math.max(cur.x1, c.box.x1), y1: Math.max(cur.y1, c.box.y1) } : { ...c.box };
  }
  if (cur) words.push(cur);
  return words;
}

/** Junta linhas próximas em blocos e devolve o que mais parece uma legenda. */
function pickBlock(lines: Line[], W: number, H: number, mask: Uint8Array): { block: Line[]; score: number } | null {
  if (!lines.length) return null;
  const sorted = lines.slice().sort((a, b) => a.box.y0 - b.box.y0);
  const blocks: Line[][] = [];
  for (const l of sorted) {
    const b = blocks[blocks.length - 1];
    const last = b?.[b.length - 1];
    const hOverlap = last ? Math.min(last.box.x1, l.box.x1) - Math.max(last.box.x0, l.box.x0) : 0;
    if (last && l.box.y0 - last.box.y1 < Math.max(last.h, l.h) * 1.3 && hOverlap > -W * 0.05) b.push(l);
    else blocks.push([l]);
  }
  let best: Line[] | null = null;
  let bestScore = 0;
  for (const b of blocks) {
    if (b.length > 3) continue;
    const x0 = Math.min(...b.map((l) => l.box.x0));
    const x1 = Math.max(...b.map((l) => l.box.x1));
    const y0 = Math.min(...b.map((l) => l.box.y0));
    const y1 = Math.max(...b.map((l) => l.box.y1));
    const cx = (x0 + x1) / 2 / W;
    const cy = (y0 + y1) / 2 / H;
    if (cy < 0.08 || cy > 0.93) continue;
    const letters = b.reduce((n, l) => n + l.comps.length, 0);
    const centered = 1 - Math.min(1, Math.abs(cx - 0.5) * 2.2);
    // Texto ocupa ~10–40% da sua caixa; manchas (roupa, luz) ocupam muito mais.
    let ink = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) ink += mask[y * W + x];
    const fill = ink / Math.max(1, (x1 - x0) * (y1 - y0));
    const fillOk = fill < 0.05 ? 0.3 : fill > 0.55 ? 0.1 : fill > 0.42 ? 0.5 : 1;
    // Letras com alturas parecidas (texto real) valem mais do que ruído.
    const hs = b.flatMap((l) => l.comps.map((c) => c.box.y1 - c.box.y0));
    const mh = median(hs);
    const regular = hs.filter((h) => h > mh * 0.55 && h < mh * 1.9).length / hs.length;
    const score = letters * (0.4 + centered) * (cy > 0.2 && cy < 0.88 ? 1 : 0.5) * fillOk * regular;
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return best ? { block: best, score: bestScore } : null;
}



const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');

function bigrams(s: string): Map<string, number> {
  const m = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const k = s.slice(i, i + 2);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}
function dice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const [k, v] of A) inter += Math.min(v, B.get(k) ?? 0);
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

/** Escolhe na transcrição a sequência de palavras que melhor explica o que o OCR leu. */
function alignToTranscript(ocrTexts: string[], widths: number[], t: number, transcript: TimedWord[]): string[] | null {
  const n = ocrTexts.length;
  if (!transcript.length || !n) return null;
  let at = transcript.findIndex((w) => w.start > t + 0.15);
  if (at < 0) at = transcript.length;
  const ocrJoined = norm(ocrTexts.join(''));
  let best: string[] | null = null;
  let bestScore = 0;
  for (let s = Math.max(0, at - n - 6); s <= Math.min(transcript.length - n, at + 2); s++) {
    const win = transcript.slice(s, s + n).map((w) => w.text);
    const textSim = dice(ocrJoined, norm(win.join('')));
    // As larguras das caixas devem acompanhar o tamanho das palavras.
    let lenSim = 0;
    for (let i = 0; i < n; i++) {
      const a = widths[i] / Math.max(1, widths.reduce((x, y) => x + y, 0));
      const b = norm(win[i]).length / Math.max(1, win.reduce((x, y) => x + norm(y).length, 0));
      lenSim += 1 - Math.min(1, Math.abs(a - b) * 3);
    }
    const score = textSim * 0.7 + (lenSim / n) * 0.3;
    if (score > bestScore) {
      bestScore = score;
      best = win;
    }
  }
  return bestScore > 0.42 ? best : null;
}

/**
 * Deteta as legendas em vários frames. `region` (normalizada) restringe a procura,
 * por exemplo quando o utilizador marca a legenda à mão.
 */
/** Máscara de texto (top-hat) recortada a uma caixa — usada pela análise do movimento. */
export function thinTextMask(img: Img, box: Box, colors: RGB[] = [[255, 255, 255]]): { mask: Uint8Array; w: number; h: number } {
  const k = Math.max(5, Math.round((15 * img.w) / 720)) | 1;
  const tm = textMask(img, colors, box, k);
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = tm.mask[(y + box.y0) * img.w + x + box.x0];
  return { mask, w, h };
}

/**
 * Divide a linha em palavras usando as posições aproximadas dadas pelo OCR: para cada
 * fronteira entre palavras escolhe o espaço vazio (coluna sem tinta) mais próximo.
 */
function splitByHints(mask: Uint8Array, W: number, line: Box, hints: [number, number][], lh: number): Box[] | null {
  const n = hints.length;
  const tight = (x0: number, x1: number): Box | null => {
    let a = Infinity, b = -1, c = Infinity, d = -1;
    for (let y = line.y0; y < line.y1; y++)
      for (let x = Math.max(line.x0, Math.floor(x0)); x < Math.min(line.x1, Math.ceil(x1)); x++)
        if (mask[y * W + x]) { if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y; }
    return b >= a ? { x0: a, y0: c, x1: b + 1, y1: d + 1 } : null;
  };
  if (n === 1) {
    const b = tight(line.x0, line.x1);
    return b ? [b] : null;
  }
  const gaps: { x0: number; x1: number }[] = [];
  let x = line.x0;
  while (x < line.x1) {
    let empty = true;
    for (let y = line.y0; y < line.y1 && empty; y++) if (mask[y * W + x]) empty = false;
    if (empty) {
      const g0 = x;
      for (;;) {
        x++;
        if (x >= line.x1) break;
        let e = true;
        for (let y = line.y0; y < line.y1 && e; y++) if (mask[y * W + x]) e = false;
        if (!e) break;
      }
      gaps.push({ x0: g0, x1: x });
    } else x++;
  }
  const cuts: number[] = [];
  const used = new Set<number>();
  for (let i = 0; i < n - 1; i++) {
    const want = (hints[i][1] + hints[i + 1][0]) / 2;
    let best = -1;
    let bd = Infinity;
    gaps.forEach((g, k) => {
      if (used.has(k)) return;
      const c = (g.x0 + g.x1) / 2;
      // Espaços maiores pesam mais (um espaço entre palavras é mais largo que entre letras).
      const d = Math.abs(c - want) / (1 + (g.x1 - g.x0) / Math.max(2, lh * 0.15));
      if (d < bd && (cuts.length === 0 || c > cuts[cuts.length - 1])) { bd = d; best = k; }
    });
    if (best < 0 || Math.abs((gaps[best].x0 + gaps[best].x1) / 2 - want) > lh * 1.6) return null;
    used.add(best);
    cuts.push((gaps[best].x0 + gaps[best].x1) / 2);
  }
  const out: Box[] = [];
  const edges = [line.x0, ...cuts, line.x1];
  for (let i = 0; i < n; i++) {
    const b = tight(edges[i], edges[i + 1]);
    if (!b) return null;
    out.push(b);
  }
  return out;
}

/** Recorte da tinta (texto escuro sobre branco), ampliado, para o OCR. */
function cropInk(ink: Uint8Array, W: number, r: Box, scale: number): OffscreenCanvas {
  const rw = r.x1 - r.x0;
  const rh = r.y1 - r.y0;
  const small = new OffscreenCanvas(rw, rh);
  const sctx = small.getContext('2d')!;
  const id = sctx.createImageData(rw, rh);
  for (let y = 0; y < rh; y++)
    for (let x = 0; x < rw; x++) {
      const v = 255 - ink[(y + r.y0) * W + x + r.x0];
      const o = (y * rw + x) * 4;
      id.data[o] = id.data[o + 1] = id.data[o + 2] = v;
      id.data[o + 3] = 255;
    }
  sctx.putImageData(id, 0, 0);
  const big = new OffscreenCanvas(Math.round(rw * scale), Math.round(rh * scale));
  const bctx = big.getContext('2d')!;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(small, 0, 0, big.width, big.height);
  return big;
}

/** Junta duas leituras do OCR: onde se sobrepõem fica a mais confiante (palavras partidas vencem juntas quando valem mais). */
function mergeReadings<T extends { text: string; conf: number; box: Box }>(a: T[], b: T[]): T[] {
  const ov = (p: Box, q: Box) => {
    const w = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0);
    const h = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0);
    if (w <= 0 || h <= 0) return 0;
    return (w * h) / Math.min((p.x1 - p.x0) * (p.y1 - p.y0), (q.x1 - q.x0) * (q.y1 - q.y0));
  };
  const out = a.slice();
  for (const w of b) {
    const hits = out.filter((o) => ov(o.box, w.box) > 0.3);
    if (!hits.length) {
      out.push(w);
      continue;
    }
    const mean = hits.reduce((n, h) => n + h.conf, 0) / hits.length;
    if (w.conf > mean + 8) {
      for (const h of hits) out.splice(out.indexOf(h), 1);
      out.push(w);
    }
  }
  return out;
}

/** Imagem da página inteira para o OCR (tinta do top-hat, texto escuro sobre branco). */
function fullInkCanvas(img: Img, ink: Uint8Array): OffscreenCanvas {
  const c = new OffscreenCanvas(img.w, img.h);
  const ctx = c.getContext('2d')!;
  const id = ctx.createImageData(img.w, img.h);
  for (let i = 0; i < img.w * img.h; i++) {
    const v = 255 - ink[i];
    id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v;
    id.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

interface Band {
  y0: number;
  y1: number;
  k: number;
}

/**
 * Encontra a faixa vertical onde estão as legendas: lê o frame inteiro com OCR e fica com
 * as palavras legíveis que se repetem na mesma zona em vários frames (e, se houver,
 * que coincidem com o que se ouve no áudio). Logótipos e texto da cena ficam de fora.
 */
async function locateBand(frames: { img: Img; t: number }[], idxs: number[], colors: RGB[], transcript?: TimedWord[]): Promise<Band | null> {
  const spoken = new Set((transcript ?? []).map((w) => norm(w.text)).filter((t) => t.length >= 2));
  type Hit = { cy: number; h: number; wgt: number; k: number };
  const byK = new Map<number, Hit[]>();
  for (const k0 of TOPHAT_K) byK.set(k0, []);
  for (const fi of idxs) {
    const { img } = frames[fi];
    for (const k0 of TOPHAT_K) {
      const k = Math.round((k0 * img.w) / 720) | 1;
      const tm = textMask(img, colors, { x0: 0, y0: 0, x1: img.w, y1: img.h }, k);
      let words: OcrWord[] = [];
      try {
        words = await ocrImage(fullInkCanvas(img, tm.ink), '11');
      } catch {
        return null;
      }
      for (const w of words) {
        const t = norm(w.text);
        const letters = t.replace(/[^\p{L}]/gu, '').length;
        const bh = w.box.y1 - w.box.y0;
        if (w.conf < 55 || letters < 2 || bh < img.h * 0.01 || bh > img.h * 0.15) continue;
        const said = spoken.size ? spoken.has(t) || [...spoken].some((s) => s.length > 3 && dice(s, t) > 0.7) : false;
        byK.get(k0)!.push({ cy: (w.box.y0 + w.box.y1) / 2 / img.h, h: bh / img.h, wgt: (w.conf / 100) * (said ? 3 : 1) * Math.min(1.5, letters / 3), k: k0 });
      }
      // Se o texto fino já foi bem lido, não é preciso tentar o top-hat largo.
      if (k0 === TOPHAT_K[0] && byK.get(k0)!.length >= 3 && idxs.length > 1) break;
    }
  }
  let best: Band | null = null;
  let bestW = 0;
  for (const [k0, hits] of byK) {
    if (!hits.length) continue;
    const mh = median(hits.map((h) => h.h));
    const win = Math.max(0.06, mh * 4);
    // Janela vertical com mais peso (as legendas variam pouco de posição).
    for (const a of hits) {
      const inWin = hits.filter((h) => Math.abs(h.cy - a.cy) < win / 2);
      const wgt = inWin.reduce((n, h) => n + h.wgt, 0);
      if (wgt > bestW) {
        bestW = wgt;
        const ys = inWin.map((h) => h.cy);
        best = { y0: Math.max(0, Math.min(...ys) - mh * 2.2), y1: Math.min(1, Math.max(...ys) + mh * 2.2), k: k0 };
      }
    }
  }
  return bestW >= 1.2 ? best : null;
}

export async function detectCaptions(
  frames: { img: Img; t: number }[],
  opts: { region?: [number, number, number, number]; frameIdx?: number[]; transcript?: TimedWord[]; onProgress?: (p: number) => void },
): Promise<DetectResult> {
  const colors = textColorCandidates(frames.map((f) => f.img));
  const captions: DetectedCaption[] = [];
  const capRatios: number[] = [];
  const idxs = opts.frameIdx ?? frames.map((_, i) => i);
  // Sem zona marcada: primeiro descobre onde ficam as legendas.
  let band: Band | null = null;
  if (!opts.region) {
    band = await locateBand(frames, idxs, colors, opts.transcript);
    if (import.meta.env.DEV) console.log('BAND', JSON.stringify(band));
  }
  // Cores do texto procuradas só na faixa das legendas (o resto do vídeo tem outras cores vivas).
  {
    const r: [number, number] | undefined = band ? [band.y0, band.y1] : opts.region ? [opts.region[1], opts.region[3]] : undefined;
    if (r) {
      const local = textColorCandidates(idxs.map((i) => frames[i].img), r);
      for (const c of local) if (!colors.some((k) => colorDist(k, c) < 40)) colors.push(c);
    }
  }
  const colorVotes = new Array(colors.length).fill(0);

  for (let k = 0; k < idxs.length; k++) {
    const fi = idxs[k];
    const { img, t } = frames[fi];
    opts.onProgress?.(k / idxs.length);
    const region: Box = opts.region
      ? { x0: Math.floor(opts.region[0] * img.w), y0: Math.floor(opts.region[1] * img.h), x1: Math.ceil(opts.region[2] * img.w), y1: Math.ceil(opts.region[3] * img.h) }
      : band
        ? { x0: 0, y0: Math.floor(band.y0 * img.h), x1: img.w, y1: Math.ceil(band.y1 * img.h) }
        : { x0: 0, y0: 0, x1: img.w, y1: img.h };
    let pick: ({ block: Line[]; score: number } & TextMask) | null = null;
    for (const k0 of band ? [band.k] : TOPHAT_K) {
      const tm = textMask(img, colors, region, Math.round((k0 * img.w) / 720) | 1);
      const gl = groupLines(components(tm.mask, img.w, img.h, true), img.h, img.w);
      const r = pickBlock(gl, img.w, img.h, tm.mask);
      // Prefere o limiar mais exigente, a menos que um mais tolerante seja claramente melhor.
      if (r && (!pick || r.score > pick.score * 1.25)) pick = { ...r, ...tm };
    }
    if (!pick) continue;
    const { block, mask, idx } = pick;

    const lines: DetectedLine[] = block.map((l) => ({
      box: l.box,
      words: splitLine(l).map((b) => {
        // Cor dominante da palavra.
        const votes = new Array(colors.length).fill(0);
        for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (mask[y * img.w + x]) votes[idx[y * img.w + x]]++;
        const colorIdx = votes.indexOf(Math.max(...votes));
        return { box: b, text: '', emph: false, colorIdx, sure: false };
      }),
    }));
    const box: Box = {
      x0: Math.min(...lines.map((l) => l.box.x0)),
      y0: Math.min(...lines.map((l) => l.box.y0)),
      x1: Math.max(...lines.map((l) => l.box.x1)),
      y1: Math.max(...lines.map((l) => l.box.y1)),
    };

    // ---- OCR do bloco: tinta do top-hat, ampliada 2×, lida em dois modos e combinada ----
    const lh = median(block.map((l) => l.h));
    const ob: Box = {
      x0: Math.max(0, box.x0 - Math.round(lh)),
      y0: Math.max(0, box.y0 - Math.round(lh * 0.8)),
      x1: Math.min(img.w, box.x1 + Math.round(lh)),
      y1: Math.min(img.h, box.y1 + Math.round(lh * 0.8)),
    };
    const scale = Math.min(3, Math.max(1.6, 70 / Math.max(8, lh)));
    let ocr: { text: string; conf: number; box: Box }[] = [];
    try {
      const cv = cropInk(pick.ink, img.w, ob, scale);
      if (import.meta.env.DEV) (globalThis as { __ocrDbg?: unknown[] }).__ocrDbg?.push(await cv.convertToBlob());
      const toFrame = (w: OcrWord) => ({
        text: w.text,
        conf: w.conf,
        box: { x0: ob.x0 + w.box.x0 / scale, y0: ob.y0 + w.box.y0 / scale, x1: ob.x0 + w.box.x1 / scale, y1: ob.y0 + w.box.y1 / scale },
      });
      const a = (await ocrImage(cv, '11')).map(toFrame);
      const b = (await ocrImage(cv, '6')).map(toFrame);
      ocr = mergeReadings(a, b);
    } catch (e) {
      console.warn('OCR indisponível', e);
    }
    // As palavras vêm do OCR (caixas fiáveis); cada uma vai para a linha onde cai o seu centro.
    lines.forEach((l, li) => {
      const src = block[li];
      const mine = ocr.filter((o) => {
        const cy = (o.box.y0 + o.box.y1) / 2;
        return cy >= l.box.y0 - 4 && cy <= l.box.y1 + 4 && o.box.x1 > l.box.x0 && o.box.x0 < l.box.x1;
      });
      const good = mine.filter((o) => /[\p{L}\p{N}]/u.test(o.text) && (o.conf > 25 || o.box.x1 - o.box.x0 > src.h));
      if (!good.length) return;
      l.words = good
        .sort((x, y) => x.box.x0 - y.box.x0)
        .map((o) => {
          const b: Box = { x0: Math.max(l.box.x0, Math.round(o.box.x0)), y0: l.box.y0, x1: Math.min(l.box.x1, Math.round(o.box.x1)), y1: l.box.y1 };
          // Caixa real da tinta desta palavra (para o tamanho e as palavras-chave).
          let x0 = b.x1;
          let x1 = b.x0;
          let y0 = b.y1;
          let y1 = b.y0;
          for (const c of src.comps) {
            const cx = (c.box.x0 + c.box.x1) / 2;
            if (cx >= b.x0 && cx <= b.x1) {
              x0 = Math.min(x0, c.box.x0);
              x1 = Math.max(x1, c.box.x1);
              y0 = Math.min(y0, c.box.y0);
              y1 = Math.max(y1, c.box.y1);
            }
          }
          if (y1 > y0 && x1 > x0) Object.assign(b, { x0, x1, y0, y1 });
          const votes = new Array(colors.length).fill(0);
          for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (mask[y * img.w + x]) votes[idx[y * img.w + x]]++;
          const text = o.text.replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{N}'’.,!?]+$/gu, '');
          return { box: b, text, emph: false, colorIdx: votes.indexOf(Math.max(...votes)), colorShare: Math.max(...votes) / Math.max(1, votes.reduce((a: number, b: number) => a + b, 0)), sure: o.conf >= 85 && text.replace(/[^\p{L}]/gu, '').length >= 2 };
        });
    });
    // ---- Segunda leitura com o PaddleOCR (PP-OCRv5): lê letras estilizadas muito melhor ----
    // Lê a linha inteira na imagem original; as caixas das palavras saem dos espaços vazios
    // da máscara mais próximos das fronteiras que o modelo indica.
    for (let li = 0; li < lines.length; li++) {
      const l = lines[li];
      const src = block[li];
      const lh = l.box.y1 - l.box.y0;
      const rb: Box = { x0: Math.max(0, l.box.x0 - lh * 0.5), y0: Math.max(0, l.box.y0 - lh * 0.3), x1: Math.min(img.w, l.box.x1 + lh * 0.5), y1: Math.min(img.h, l.box.y1 + lh * 0.3) };
      let r: Awaited<ReturnType<typeof readLine>> = null;
      try {
        r = await readLine(img, rb);
      } catch (e) {
        if (import.meta.env.DEV) console.warn('PP-OCR indisponível', e);
        break;
      }
      // Quase ilegível para o PaddleOCR: provavelmente não é legenda (objetos da cena).
      if (!r || r.conf < 0.5) {
        for (const w of l.words) w.sure = false;
        continue;
      }
      if (r.conf < 0.7) continue;
      const toks = r.words.filter((w) => /[\p{L}\p{N}]/u.test(w.text));
      if (!toks.length) continue;
      // O PaddleOCR às vezes cola palavras ("QUEQUERO"): se o Tesseract leu o mesmo texto com
      // mais palavras, fica a divisão do Tesseract (confirmada pela segunda leitura).
      {
        const tj = norm(l.words.map((w) => w.text).join(''));
        const pj = norm(toks.map((t) => t.text).join(''));
        if (l.words.length > toks.length && tj.length >= 3 && dice(tj, pj) > 0.8) {
          for (const w of l.words) if (/\p{L}/u.test(w.text)) w.sure = true;
          continue;
        }
      }
      const tesseractLetters = l.words.filter((w) => w.sure).reduce((n, w) => n + w.text.length, 0);
      // Só substitui se a leitura nova for pelo menos tão completa como a do Tesseract.
      if (toks.reduce((n, t) => n + t.text.length, 0) < tesseractLetters * 0.7) continue;
      const boxes = splitByHints(mask, img.w, l.box, toks.map((t) => [rb.x0 + t.x0 * (rb.x1 - rb.x0), rb.x0 + t.x1 * (rb.x1 - rb.x0)]), lh);
      if (!boxes) continue;
      l.words = toks.map((t, i) => {
        const b = boxes[i];
        let x0 = b.x1, x1 = b.x0, y0 = b.y1, y1 = b.y0;
        for (const c of src.comps) {
          const cx = (c.box.x0 + c.box.x1) / 2;
          if (cx >= b.x0 && cx <= b.x1) {
            x0 = Math.min(x0, c.box.x0); x1 = Math.max(x1, c.box.x1);
            y0 = Math.min(y0, c.box.y0); y1 = Math.max(y1, c.box.y1);
          }
        }
        const wb: Box = y1 > y0 && x1 > x0 ? { x0, y0, x1, y1 } : b;
        const votes = new Array(colors.length).fill(0);
        for (let y = wb.y0; y < wb.y1; y++) for (let x = wb.x0; x < wb.x1; x++) if (mask[y * img.w + x]) votes[idx[y * img.w + x]]++;
        const text = t.text.replace(/^[^\p{L}\p{N}'’]+|[^\p{L}\p{N}'’.,!?]+$/gu, '');
        return { box: wb, text, emph: false, colorIdx: votes.indexOf(Math.max(...votes)), colorShare: Math.max(...votes) / Math.max(1, votes.reduce((a: number, b: number) => a + b, 0)), sure: t.conf >= 0.85 && /\p{L}/u.test(text) };
      });
    }
    // Corta cada linha às palavras lidas a sério (pedaços de fundo ao lado ficam de fora).
    for (const l of lines) {
      const real = l.words.filter((w) => w.sure || w.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2);
      if (real.length && real.length < l.words.length) {
        const first = l.words.indexOf(real[0]);
        const last = l.words.lastIndexOf(real[real.length - 1]);
        l.words = l.words.slice(first, last + 1);
        l.box = {
          x0: Math.min(...l.words.map((w) => w.box.x0)),
          y0: l.box.y0,
          x1: Math.max(...l.words.map((w) => w.box.x1)),
          y1: l.box.y1,
        };
      }
    }
    // Linhas onde o OCR não leu nada são quase sempre ruído (se houver outras com texto).
    const readable = lines.filter((l) => l.words.some((w) => w.text));
    if (readable.length && readable.length < lines.length) {
      for (let li = lines.length - 1; li >= 0; li--) if (!lines[li].words.some((w) => w.text)) {
        lines.splice(li, 1);
        block.splice(li, 1);
      }
    }
    // Corrige com a transcrição (o que se ouve no vídeo é o que está escrito).
    const all = lines.flatMap((l) => l.words);
    const fixed = opts.transcript ? alignToTranscript(all.map((w) => w.text), all.map((w) => w.box.x1 - w.box.x0), t, opts.transcript) : null;
    if (fixed)
      all.forEach((w, i) => {
        if (norm(w.text) !== norm(fixed[i]) || w.text) w.sure = w.sure || dice(norm(w.text), norm(fixed[i])) > 0.55;
        w.text = fixed[i];
      });
    // Palavras sem texto legível recebem um texto neutro do mesmo comprimento aproximado.
    for (const w of all) {
      if (!w.text.replace(/[^\p{L}\p{N}]/gu, '')) {
        const n = Math.max(2, Math.round(((w.box.x1 - w.box.x0) / Math.max(1, w.box.y1 - w.box.y0)) * 1.8));
        w.text = 'o'.repeat(Math.min(12, n));
      }
    }

    // ---- Palavras-chave: letras claramente maiores do que as restantes ----
    // Mede a altura típica das letras de cada palavra (sem depender do texto lido).
    const letterH = all.map((w) => xHeight(mask, img.w, w.box));
    for (let i = 0; i < all.length; i++) {
      const hh = all[i].box.y1 - all[i].box.y0;
      if (hh > 4 && letterH[i] > 0) capRatios.push(letterH[i] / hh);
    }
    const base = percentile(letterH.filter((h) => h > 0), 0.3);
    // Palavras de 1–2 letras medem mal; o destaque por tamanho tem de ser claro.
    all.forEach((w, i) => (w.emph = all.length > 1 && w.text.replace(/[^\p{L}]/gu, '').length >= 3 && letterH[i] > base * 1.4));
    all.forEach((w, i) => ((w as DetectedWord & { lh?: number }).lh = letterH[i]));
    if (all.length > 0 && all.every((w) => w.emph)) all.forEach((w) => (w.emph = false));
    all.forEach((w) => colorVotes[w.colorIdx]++);

    captions.push({
      frameIdx: fi,
      box: {
        x0: Math.min(...lines.map((l) => l.box.x0)),
        y0: Math.min(...lines.map((l) => l.box.y0)),
        x1: Math.max(...lines.map((l) => l.box.x1)),
        y1: Math.max(...lines.map((l) => l.box.y1)),
      },
      lines,
      marked: lines.map((l) => l.words.map((w) => (w.emph ? `*${w.text}*` : w.text)).join(' ')),
      highlighted: null,
      mask,
    });
  }
  opts.onProgress?.(1);

  // Palavras-chave por tamanho, com a referência de TODO o vídeo (numa legenda só com palavras
  // grandes ou pequenas a referência local engana-se).
  {
    const ws = captions.flatMap((c) => c.lines.flatMap((l) => l.words)) as (DetectedWord & { lh?: number })[];
    const hs = ws.map((w) => w.lh ?? 0).filter((h) => h > 0);
    if (captions.length >= 3 && hs.length >= 8) {
      const gBase = percentile(hs, 0.3);
      for (const w of ws) w.emph = w.text.replace(/[^\p{L}]/gu, '').length >= 3 && (w.lh ?? 0) > gBase * 1.4;
      for (const c of captions) {
        const cw = c.lines.flatMap((l) => l.words);
        if (cw.length > 0 && cw.every((w) => w.emph)) cw.forEach((w) => (w.emph = false));
        c.marked = c.lines.map((l) => l.words.map((w) => (w.emph ? `*${w.text}*` : w.text)).join(' '));
      }
    }
  }

  const mainColor = colorVotes.indexOf(Math.max(...colorVotes));
  // Uma cor que aparece numa única palavra por legenda é o destaque da palavra ativa.
  let highlightColor: RGB | null = null;
  let highlightIdx = -1;
  for (let c = 0; c < colors.length; c++) {
    if (c === mainColor) continue;
    const perCap = captions.map((cp) => cp.lines.flatMap((l) => l.words).filter((w) => w.colorIdx === c).length);
    if (perCap.filter((n) => n === 1).length >= Math.max(1, captions.length * 0.5)) {
      highlightColor = colors[c];
      highlightIdx = c;
      for (const cp of captions) cp.highlighted = cp.lines.flatMap((l) => l.words).find((w) => w.colorIdx === c)?.text ?? null;
    }
  }
  // Senão: uma segunda cor usada numa minoria das palavras de muitas legendas = palavras-chave coloridas.
  const goodCaps = captions.filter((cp) => {
    const ws = cp.lines.flatMap((l) => l.words);
    return ws.length && ws.filter((w) => w.sure).length / ws.length >= 0.5;
  });
  if (highlightIdx < 0 && goodCaps.length >= 2) {
    let best = -1;
    let bestN = 0;
    for (let c = 0; c < colors.length; c++) {
      if (c === mainColor) continue;
      let n = 0;
      for (const cp of goodCaps) {
        const ws = cp.lines.flatMap((l) => l.words).filter((w) => w.text.replace(/[^\p{L}]/gu, '').length >= 2);
        const k = ws.filter((w) => w.colorIdx === c && (w.colorShare ?? 1) >= 0.7).length;
        if (k >= 1 && k <= Math.max(1, Math.ceil(ws.length * 0.6)) && k < ws.length) n++;
      }
      if (n > bestN) { bestN = n; best = c; }
    }
    if (best >= 0 && bestN >= Math.max(2, goodCaps.length * 0.2)) {
      highlightColor = colors[best];
      highlightIdx = best;
    }
  }
  // Em maiúsculas quase todas as palavras têm a altura-x igual à altura total; em minúsculas,
  // a maioria tem letras que sobem ou descem (h, l, p, g…).
  const low = capRatios.filter((r) => r < 0.75).length;
  const uppercase = capRatios.length >= 4 ? low / capRatios.length < 0.25 : undefined;
  return { captions, colors, mainColor, highlightColor, highlightIdx, uppercase };
}

/**
 * Altura-x de uma palavra: a faixa de linhas onde a tinta é mais densa (onde estão quase
 * todas as letras). Não depende do texto lido nem de letras coladas.
 */
function xHeight(mask: Uint8Array, W: number, b: Box): number {
  const rows: number[] = [];
  for (let y = b.y0; y < b.y1; y++) {
    let n = 0;
    for (let x = b.x0; x < b.x1; x++) n += mask[y * W + x];
    rows.push(n);
  }
  if (!rows.length) return 0;
  const mx = Math.max(...rows);
  if (!mx) return 0;
  const peak = rows.indexOf(mx);
  let a = peak;
  let z = peak;
  while (a > 0 && rows[a - 1] >= mx * 0.4) a--;
  while (z < rows.length - 1 && rows[z + 1] >= mx * 0.4) z++;
  return z - a + 1;
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function percentile(a: number[], p: number): number {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
}

export { luminance };
