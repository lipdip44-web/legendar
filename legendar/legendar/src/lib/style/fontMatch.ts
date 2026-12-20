import { allVariants, nearestWeight, type FontCategory, type FontDef } from '../captions/fontCatalog';
import { ensureAllFonts, ensureFont, fontString } from '../captions/fonts';

const SPACINGS = [0, -0.035, 0.04];
import { blur3, maskBounds, resampleMask, type Box } from './raster';

export interface FontCandidate {
  family: string;
  weight: number;
  italic: boolean;
  score: number;
  /** Espaçamento entre letras que melhor encaixou (em em) */
  letterSpacing: number;
  /** Altura da maiúscula "H" a 100px (para converter altura real → tamanho) */
  capAt100: number;
  /** Altura média da tinta do texto testado a 100px */
  inkHeightAt100: number;
  /** Altura da tinta a 100px para cada alvo recebido (mesma ordem; NaN se ignorado) */
  inks: number[];
  /** Semelhança de cada alvo (diagnóstico) */
  parts?: number[];
}

const TH = 52; // altura normalizada da comparação (mais alta = distingue fontes parecidas)

export interface MatchTarget {
  /** Máscara binária (0/1) */
  mask: Uint8Array;
  /** Largura da máscara */
  w: number;
  /** Caixa (na máscara) com a forma a comparar */
  box: Box;
  /** Texto que essa forma representa */
  text: string;
}

/**
 * Compara a forma real do texto no vídeo com o mesmo texto desenhado em cada variante do
 * catálogo e devolve as mais parecidas. Funciona 100% no navegador.
 */
export interface MatchOpts {
  italic: boolean | null;
  guesses: string[];
  category?: FontCategory;
  weightHint?: number;
  /** Famílias a testar (por omissão: catálogo local). Fontes remotas são descarregadas. */
  pool?: FontDef[];
  /** Variantes exatas a testar sempre (ex.: sugestões do reconhecedor) */
  extra?: { family: string; weight: number; italic: boolean }[];
  /** Quantas variantes passam do pré-filtro para a comparação completa */
  shortlist?: number;
  /** Máximo de pesos testados por família e estilo (rapidez) */
  maxWeights?: number;
  onProgress?: (done: number, total: number) => void;
}

/** Variantes de uma família a testar (pesos perto da pista, itálico conforme pedido). */
function variantsOf(def: FontDef, opts: MatchOpts): { def: FontDef; weight: number; italic: boolean }[] {
  const out: { def: FontDef; weight: number; italic: boolean }[] = [];
  const maxW = opts.maxWeights ?? 3;
  const pick = (list: number[]) => {
    if (list.length <= maxW) return list;
    const hint = opts.weightHint ?? 600;
    return list
      .slice()
      .sort((a, b) => Math.abs(a - hint) - Math.abs(b - hint))
      .slice(0, maxW);
  };
  if (opts.italic !== true || !def.italics.length) for (const w of pick(def.weights)) out.push({ def, weight: w, italic: false });
  if (opts.italic !== false) for (const w of pick(def.italics)) out.push({ def, weight: w, italic: true });
  return out;
}

/** Carrega fontes em paralelo (limitado), sem deixar uma fonte lenta parar tudo. */
async function loadAll(vs: { def: FontDef; weight: number; italic: boolean }[], onProgress?: (d: number, t: number) => void) {
  let i = 0;
  let done = 0;
  const ok = new Set<number>();
  const worker = async () => {
    while (i < vs.length) {
      const k = i++;
      const v = vs[k];
      const t = new Promise<void>((r) => setTimeout(r, 6000));
      await Promise.race([ensureFont(v.def.family, v.weight, v.italic), t]);
      if (document.fonts.check(fontString(v.def.family, v.weight, 20, v.italic))) ok.add(k);
      onProgress?.(++done, vs.length);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  return vs.filter((_, k) => ok.has(k));
}

/**
 * Compara a forma real do texto no vídeo com o mesmo texto desenhado em cada variante e
 * devolve as mais parecidas. Funciona 100% no navegador.
 */
export async function matchFont(targets: MatchTarget[], opts: MatchOpts): Promise<FontCandidate[]> {
  const isUsable = (t: MatchTarget) => t.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && t.box.y1 - t.box.y0 >= 6;
  const usable = targets.filter(isUsable);
  if (!usable.length) return [];
  const indexOf = targets.map((t) => usable.indexOf(t));

  let variants: { def: FontDef; weight: number; italic: boolean }[];
  if (opts.pool) {
    variants = opts.pool.flatMap((d) => variantsOf(d, opts));
    for (const e of opts.extra ?? []) {
      const d = opts.pool.find((p) => p.family === e.family);
      if (d && !variants.some((v) => v.def === d && v.weight === e.weight && v.italic === e.italic)) variants.push({ def: d, weight: nearestWeight(d, e.weight, e.italic), italic: e.italic && d.italics.length > 0 });
    }
    variants = await loadAll(variants, opts.onProgress);
  } else {
    await ensureAllFonts();
    variants = allVariants();
  }
  if (!variants.length) return [];

  const prepared = usable.map((t) => {
    const bw = t.box.x1 - t.box.x0;
    const bh = t.box.y1 - t.box.y0;
    const tw = Math.max(8, Math.round((TH * bw) / bh));
    const raw = resampleMask(t.mask, t.w, t.box, tw, TH);
    let fill = 0;
    const bin = new Float32Array(raw.length);
    for (let k = 0; k < raw.length; k++) {
      bin[k] = raw[k] >= 0.5 ? 1 : 0;
      fill += bin[k];
    }
    return { ...t, ar: bw / bh, tw, bin: blur3(bin, tw, TH), fill: fill / raw.length };
  });

  const canvas = new OffscreenCanvas(2400, 260);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const results: FontCandidate[] = [];

  // Pré-filtro rápido (sem desenhar): proporção largura/altura do texto em cada variante.
  const quick = variants.map((v) => {
    let err = 0;
    for (const t of prepared) {
      ctx.font = fontString(v.def.family, v.weight, 100, v.italic);
      setLs(ctx, 0);
      const m = ctx.measureText(t.text);
      const inkH = Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
      const ar0 = (m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / inkH;
      const ar1 = (ar0 * inkH - 3.5 * Math.max(0, t.text.length - 1)) / inkH;
      const ar2 = (ar0 * inkH + 4 * Math.max(0, t.text.length - 1)) / inkH;
      err += Math.min(Math.abs(Math.log(ar0 / t.ar)), Math.abs(Math.log(Math.max(0.1, ar1) / t.ar)), Math.abs(Math.log(ar2 / t.ar)));
    }
    const guessed = opts.guesses.some((g) => g.toLowerCase() === v.def.family.toLowerCase()) || (opts.extra ?? []).some((e) => e.family === v.def.family);
    return { v, guessed, err: err / prepared.length - (guessed ? 0.08 : 0) - (opts.category && v.def.category === opts.category ? 0.03 : 0) };
  });
  quick.sort((a, b) => a.err - b.err);
  const limit = opts.shortlist ?? 36;
  const shortlist = [...quick.slice(0, limit), ...quick.slice(limit).filter((q) => q.guessed)].map((q) => q.v);

  let n = 0;
  for (const { def, weight, italic } of shortlist) {
    if (++n % 12 === 0) await new Promise((r) => setTimeout(r, 0)); // não bloquear a página
    let best = { score: -1, ink: 0, ls: 0, inks: [] as number[], parts: [] as number[] };
    // Espaçamento que faz a largura bater certo com o vídeo (muitas legendas apertam ou
    // alargam as letras): mediana sobre os alvos.
    const fitLs = fitSpacing(ctx, prepared, def.family, weight, italic);
    const spacings = fitLs !== null && SPACINGS.every((x) => Math.abs(x - fitLs) > 0.012) ? [...SPACINGS, fitLs] : SPACINGS;
    for (const ls of spacings) {
      let ink = 0;
      const inks: number[] = [];
      const parts: number[] = [];
      for (const t of prepared) {
        const r = renderText(ctx, canvas, t.text, def.family, weight, italic, ls);
        inks.push(r ? r.inkAt100 : NaN);
        if (!r) continue;
        const arC = (r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0);
        const raw = resampleMask(r.mask, r.w, r.box, t.tw, TH);
        const shape = shapeScore(t.bin, t.fill, raw, t.tw, TH);
        const arPenalty = Math.exp(-3.2 * Math.abs(Math.log(arC / t.ar)));
        parts.push(shape * arPenalty);
        ink += r.inkAt100;
      }
      const sc = robustMean(parts, prepared.length);
      if (sc > best.score) best = { score: sc, ink: ink / Math.max(1, parts.length), ls, inks, parts };
    }
    let score = best.score;
    const gi = opts.guesses.findIndex((g) => g.toLowerCase() === def.family.toLowerCase());
    if (gi >= 0) score *= 1.03 - Math.min(gi, 3) * 0.007;
    if (opts.category && def.category === opts.category) score *= 1.015;
    if (opts.weightHint && Math.abs(weight - opts.weightHint) <= 100) score *= 1.01;
    if (opts.italic !== null && italic !== opts.italic) score *= 0.9;
    ctx.font = fontString(def.family, weight, 100, italic);
    setLs(ctx, 0);
    const capAt100 = ctx.measureText('H').actualBoundingBoxAscent || 70;
    results.push({ family: def.family, weight, italic, score, letterSpacing: best.ls, capAt100, inkHeightAt100: best.ink, inks: indexOf.map((i) => (i >= 0 ? best.inks[i] : NaN)), parts: best.parts });
  }
  return results.sort((a, b) => b.score - a.score);
}

/**
 * Média que ignora os piores alvos: uma palavra mal lida pelo OCR (letra a mais ou a menos)
 * baixa todas as fontes, mas não deve esconder a fonte certa, que encaixa nas outras.
 * Com 3+ alvos usa os melhores 2/3.
 */
function robustMean(parts: number[], n: number): number {
  if (!n) return 0;
  const all = parts.concat(Array(Math.max(0, n - parts.length)).fill(0)).sort((a, b) => b - a);
  const k = n >= 5 ? Math.ceil(n * 0.6) : n >= 3 ? Math.ceil(n * 0.67) : n;
  let t = 0;
  for (let i = 0; i < k; i++) t += all[i];
  return t / k;
}

/**
 * Semelhança de forma entre o texto do vídeo e o desenhado: primeiro iguala a quantidade de
 * tinta (a compressão do vídeo engrossa/afina os traços), depois compara a forma das letras,
 * aceitando pequenos desvios de 1 píxel. A diferença de espessura pesa pouco à parte.
 */
function shapeScore(tBlur: Float32Array, tFill: number, cand: Float32Array, w: number, h: number): number {
  const n = cand.length;
  const sorted = Float32Array.from(cand).sort();
  const k = Math.min(n - 1, Math.max(0, Math.floor(n * (1 - tFill))));
  const tau = Math.max(0.05, Math.min(0.95, sorted[k]));
  const bin = new Float32Array(n);
  let cFill = 0;
  for (let i = 0; i < n; i++) {
    bin[i] = cand[i] >= 0.5 ? 1 : 0;
    cFill += bin[i];
  }
  cFill /= n;
  const norm = new Float32Array(n);
  for (let i = 0; i < n; i++) norm[i] = cand[i] >= tau ? 1 : 0;
  const cb = blur3(norm, w, h);
  let best = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      let inter = 0;
      let uni = 0;
      for (let y = 0; y < h; y++) {
        const yy = y + dy;
        for (let x = 0; x < w; x++) {
          const a = tBlur[y * w + x];
          const xx = x + dx;
          const b = yy >= 0 && yy < h && xx >= 0 && xx < w ? cb[yy * w + xx] : 0;
          inter += a < b ? a : b;
          uni += a > b ? a : b;
        }
      }
      const v = uni ? inter / uni : 0;
      if (v > best) best = v;
    }
  // Espessura: penalização suave (para escolher o peso certo sem esconder a forma).
  const weightPen = Math.exp(-0.6 * Math.abs(Math.log(Math.max(0.01, cFill) / Math.max(0.01, tFill))));
  return best * weightPen;
}

/** Espaçamento entre letras (em em) que iguala a proporção largura/altura de cada alvo. */
function fitSpacing(ctx: OffscreenCanvasRenderingContext2D, ts: { text: string; ar: number }[], family: string, weight: number, italic: boolean): number | null {
  ctx.font = fontString(family, weight, 100, italic);
  setLs(ctx, 0);
  const vals: number[] = [];
  for (const t of ts) {
    const n = [...t.text].length;
    if (n < 4) continue;
    const m = ctx.measureText(t.text);
    const inkH = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
    const inkW = m.actualBoundingBoxRight + m.actualBoundingBoxLeft;
    if (inkH <= 0) continue;
    vals.push((t.ar * inkH - inkW) / (n - 1) / 100);
  }
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  const v = vals[Math.floor(vals.length / 2)];
  return Math.max(-0.1, Math.min(0.15, Math.round(v * 1000) / 1000));
}

function setLs(ctx: OffscreenCanvasRenderingContext2D, em: number) {
  const c = ctx as unknown as { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = `${em * 100}px`;
}

function renderText(ctx: OffscreenCanvasRenderingContext2D, canvas: OffscreenCanvas, text: string, family: string, weight: number, italic: boolean, ls = 0) {
  const size = 100;
  ctx.font = fontString(family, weight, size, italic);
  setLs(ctx, ls);
  const width = Math.min(canvas.width - 60, Math.ceil(ctx.measureText(text).width) + 40);
  const h = 200;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 30, 140, canvas.width - 60);
  const w = width + 30;
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 110 ? 1 : 0;
  const box = maskBounds(mask, w, h);
  if (!box) return null;
  return { mask, w, box, inkAt100: box.y1 - box.y0 };
}

/**
 * Divide uma linha em palavras pelas maiores colunas vazias (sabemos quantas palavras há).
 * Devolve as caixas de cada palavra, por ordem, ou null se não for possível.
 */
export function splitWords(mask: Uint8Array, w: number, line: Box, count: number): Box[] | null {
  if (count <= 1) return [line];
  const cols: number[] = [];
  for (let x = line.x0; x < line.x1; x++) {
    let s = 0;
    for (let y = line.y0; y < line.y1; y++) s += mask[y * w + x];
    cols.push(s);
  }
  const gaps: { x0: number; x1: number }[] = [];
  let i = 0;
  while (i < cols.length) {
    if (cols[i] === 0) {
      const g0 = i;
      while (i < cols.length && cols[i] === 0) i++;
      gaps.push({ x0: g0, x1: i });
    } else i++;
  }
  if (gaps.length < count - 1) return null;
  const chosen = gaps
    .slice()
    .sort((a, b) => b.x1 - b.x0 - (a.x1 - a.x0))
    .slice(0, count - 1)
    .sort((a, b) => a.x0 - b.x0);
  // Os espaços entre palavras têm de ser claramente maiores do que os entre letras.
  const smallestWordGap = Math.min(...chosen.map((g) => g.x1 - g.x0));
  const others = gaps.filter((g) => !chosen.includes(g)).map((g) => g.x1 - g.x0);
  const biggestLetterGap = others.length ? Math.max(...others) : 0;
  if (smallestWordGap <= biggestLetterGap) return null;
  const boxes: Box[] = [];
  let start = 0;
  for (const g of [...chosen, { x0: cols.length, x1: cols.length }]) {
    const b = maskBounds(mask, w, mask.length / w, { x0: line.x0 + start, y0: line.y0, x1: line.x0 + g.x0, y1: line.y1 });
    if (!b) return null;
    boxes.push(b);
    start = g.x1;
  }
  return boxes;
}
