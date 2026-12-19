import { allVariants, type FontCategory } from '../captions/fontCatalog';
import { ensureAllFonts, fontString } from '../captions/fonts';

const SPACINGS = [0, -0.035];
import { blur3, maskBounds, resampleMask, softIoU, type Box } from './raster';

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
}

const TH = 40; // altura normalizada da comparação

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
export async function matchFont(
  targets: MatchTarget[],
  opts: { italic: boolean | null; guesses: string[]; category?: FontCategory; weightHint?: number },
): Promise<FontCandidate[]> {
  await ensureAllFonts();
  const isUsable = (t: MatchTarget) => t.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 2 && t.box.y1 - t.box.y0 >= 6;
  const usable = targets.filter(isUsable);
  if (!usable.length) return [];
  const indexOf = targets.map((t) => usable.indexOf(t));

  const prepared = usable.map((t) => {
    const bw = t.box.x1 - t.box.x0;
    const bh = t.box.y1 - t.box.y0;
    const tw = Math.max(8, Math.round((TH * bw) / bh));
    return { ...t, ar: bw / bh, tw, vec: blur3(resampleMask(t.mask, t.w, t.box, tw, TH), tw, TH) };
  });

  const canvas = new OffscreenCanvas(2400, 260);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const results: FontCandidate[] = [];

  // Pré-filtro rápido (sem desenhar): proporção largura/altura do texto em cada variante.
  // Só as mais prováveis passam para a comparação píxel a píxel — muito mais rápido em PCs fracos.
  const quick = allVariants().map((v) => {
    let err = 0;
    for (const t of prepared) {
      ctx.font = fontString(v.def.family, v.weight, 100, v.italic);
      setLs(ctx, 0);
      const m = ctx.measureText(t.text);
      const inkH = Math.max(1, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
      const ar0 = (m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / inkH;
      // Considera também o espaçamento apertado (reduz a largura).
      const ar1 = (ar0 * inkH - 3.5 * Math.max(0, t.text.length - 1)) / inkH;
      err += Math.min(Math.abs(Math.log(ar0 / t.ar)), Math.abs(Math.log(Math.max(0.1, ar1) / t.ar)));
    }
    const guessed = opts.guesses.some((g) => g.toLowerCase() === v.def.family.toLowerCase());
    return { v, err: err / prepared.length - (guessed ? 0.08 : 0) - (opts.category && v.def.category === opts.category ? 0.03 : 0) };
  });
  quick.sort((a, b) => a.err - b.err);
  const shortlist = quick.slice(0, 36).map((q) => q.v);

  for (const { def, weight, italic } of shortlist) {
    // Testa também espaçamento apertado (muito usado em legendas modernas).
    let best = { score: -1, ink: 0, ls: 0, inks: [] as number[] };
    for (const ls of SPACINGS) {
      let total = 0;
      let ink = 0;
      const inks: number[] = [];
      for (const t of prepared) {
        const r = renderText(ctx, canvas, t.text, def.family, weight, italic, ls);
        inks.push(r ? r.inkAt100 : NaN);
        if (!r) continue;
        const arC = (r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0);
        const vec = blur3(resampleMask(r.mask, r.w, r.box, t.tw, TH), t.tw, TH);
        const shape = softIoU(t.vec, vec);
        const arPenalty = Math.exp(-3.2 * Math.abs(Math.log(arC / t.ar)));
        total += shape * arPenalty;
        ink += r.inkAt100;
      }
      const sc = total / prepared.length;
      if (sc > best.score) best = { score: sc, ink: ink / prepared.length, ls, inks };
    }
    let score = best.score;
    // Pequenas preferências (desempate) pelas pistas da IA de visão.
    const gi = opts.guesses.findIndex((g) => g.toLowerCase() === def.family.toLowerCase());
    if (gi >= 0) score *= 1.04 - gi * 0.01;
    if (opts.category && def.category === opts.category) score *= 1.02;
    if (opts.weightHint && Math.abs(weight - opts.weightHint) <= 100) score *= 1.01;
    if (opts.italic !== null && italic !== opts.italic) score *= 0.9;
    ctx.font = fontString(def.family, weight, 100, italic);
    setLs(ctx, 0);
    const capAt100 = ctx.measureText('H').actualBoundingBoxAscent || 70;
    results.push({ family: def.family, weight, italic, score, letterSpacing: best.ls, capAt100, inkHeightAt100: best.ink, inks: indexOf.map((i) => (i >= 0 ? best.inks[i] : NaN)) });
  }
  return results.sort((a, b) => b.score - a.score);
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
