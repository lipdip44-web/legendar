import { FONT_CATALOG, nearestWeight, type FontCategory } from '../captions/fontCatalog';
import { ensureAllFonts, fontString } from '../captions/fonts';
import { blur3, maskBounds, resampleMask, softIoU, type Box } from './raster';

export interface FontCandidate {
  family: string;
  weight: number;
  score: number;
  /** Altura da tinta a 100px para o texto testado (para deduzir o tamanho) */
  inkHeightAt100: number;
}

const TH = 40; // altura normalizada da comparação

interface Target {
  /** Máscara binária da linha de texto recortada */
  mask: Uint8Array;
  w: number;
  box: Box;
  text: string;
}

/**
 * Compara a forma real do texto no vídeo com o mesmo texto desenhado em cada fonte do
 * catálogo (todas as espessuras) e devolve as mais parecidas. Funciona 100% no navegador.
 */
export async function matchFont(
  targets: Target[],
  opts: { italic: boolean; guesses: string[]; category?: FontCategory; weightHint?: number },
): Promise<FontCandidate[]> {
  await ensureAllFonts();
  const usable = targets.filter((t) => t.text.replace(/\s/g, '').length >= 3);
  if (!usable.length) return [];

  const prepared = usable.map((t) => {
    const bw = t.box.x1 - t.box.x0;
    const bh = t.box.y1 - t.box.y0;
    const tw = Math.max(8, Math.round((TH * bw) / bh));
    return { ...t, ar: bw / bh, tw, vec: blur3(resampleMask(t.mask, t.w, t.box, tw, TH), tw, TH) };
  });

  const canvas = new OffscreenCanvas(2400, 260);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const results: FontCandidate[] = [];

  for (const def of FONT_CATALOG) {
    for (const weight of def.weights) {
      let total = 0;
      let ink = 0;
      for (const t of prepared) {
        const r = renderText(ctx, canvas, t.text, def.family, weight, opts.italic);
        if (!r) continue;
        const arC = (r.box.x1 - r.box.x0) / (r.box.y1 - r.box.y0);
        const vec = blur3(resampleMask(r.mask, r.w, r.box, t.tw, TH), t.tw, TH);
        const shape = softIoU(t.vec, vec);
        const arPenalty = Math.exp(-3.2 * Math.abs(Math.log(arC / t.ar)));
        total += shape * arPenalty;
        ink += r.inkAt100;
      }
      let score = total / prepared.length;
      // Pequena preferência pelas sugestões da IA e pela categoria indicada (desempate).
      const gi = opts.guesses.findIndex((g) => g.toLowerCase() === def.family.toLowerCase());
      if (gi >= 0) score *= 1.04 - gi * 0.01;
      if (opts.category && def.category === opts.category) score *= 1.02;
      if (opts.weightHint && nearestWeight(def, opts.weightHint) === weight) score *= 1.01;
      results.push({ family: def.family, weight, score, inkHeightAt100: ink / prepared.length });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}

function renderText(
  ctx: OffscreenCanvasRenderingContext2D,
  canvas: OffscreenCanvas,
  text: string,
  family: string,
  weight: number,
  italic: boolean,
): { mask: Uint8Array; w: number; box: Box; inkAt100: number } | null {
  const size = 100;
  ctx.font = fontString(family, weight, size, italic);
  const width = Math.min(canvas.width - 40, Math.ceil(ctx.measureText(text).width) + 20);
  const h = 200;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, 20, 140, canvas.width - 40);
  const w = width + 20;
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = data[i * 4 + 3] > 110 ? 1 : 0;
  const box = maskBounds(mask, w, h);
  if (!box) return null;
  return { mask, w, box, inkAt100: box.y1 - box.y0 };
}
