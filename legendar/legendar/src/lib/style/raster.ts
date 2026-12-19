import type { RGB } from './colors';
import { colorDist } from './colors';

/** Imagem RGBA simples, independente de canvas. */
export interface Img {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function toImg(source: CanvasImageSource, w: number, h: number): Img {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  return { w, h, data: d.data };
}

export function samplePixels(img: Img, box: Box, maxSamples = 40000): RGB[] {
  const out: RGB[] = [];
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const step = Math.max(1, Math.floor(Math.sqrt((bw * bh) / maxSamples)));
  for (let y = box.y0; y < box.y1; y += step) {
    for (let x = box.x0; x < box.x1; x += step) {
      const i = (y * img.w + x) * 4;
      out.push([img.data[i], img.data[i + 1], img.data[i + 2]]);
    }
  }
  return out;
}

/** Máscara binária (0/1) dos píxeis próximos de qualquer uma das cores. */
export function colorMask(img: Img, box: Box, colors: RGB[], tol: number): { mask: Uint8Array; w: number; h: number } {
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = ((y + box.y0) * img.w + (x + box.x0)) * 4;
      const p: RGB = [img.data[i], img.data[i + 1], img.data[i + 2]];
      for (const c of colors) {
        if (colorDist(p, c) < tol) {
          mask[y * w + x] = 1;
          break;
        }
      }
    }
  }
  return { mask, w, h };
}

export function clampBox(b: Box, w: number, h: number): Box {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(b.x0)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(b.y0)));
  const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(b.x1)));
  const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(b.y1)));
  return { x0, y0, x1, y1 };
}

export function padBox(b: Box, px: number, py: number): Box {
  return { x0: b.x0 - px, y0: b.y0 - py, x1: b.x1 + px, y1: b.y1 + py };
}

/** Caixa envolvente dos píxeis ativos da máscara. */
export function maskBounds(mask: Uint8Array, w: number, h: number, region?: Box): Box | null {
  const r = region ?? { x0: 0, y0: 0, x1: w, y1: h };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = r.y0; y < r.y1; y++) {
    for (let x = r.x0; x < r.x1; x++) {
      if (mask[y * w + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/** Remove componentes pequenos (ruído) mantendo os que parecem letras. */
export function denoise(mask: Uint8Array, w: number, h: number, minArea: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  const comp: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    stack.length = 0;
    comp.length = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      comp.push(j);
      const x = j % w;
      const y = (j / w) | 0;
      if (x > 0 && mask[j - 1] && !seen[j - 1]) (seen[j - 1] = 1), stack.push(j - 1);
      if (x < w - 1 && mask[j + 1] && !seen[j + 1]) (seen[j + 1] = 1), stack.push(j + 1);
      if (y > 0 && mask[j - w] && !seen[j - w]) (seen[j - w] = 1), stack.push(j - w);
      if (y < h - 1 && mask[j + w] && !seen[j + w]) (seen[j + w] = 1), stack.push(j + w);
    }
    if (comp.length >= minArea) for (const j of comp) out[j] = 1;
  }
  return out;
}

/** Faixas horizontais com texto (projeção por linhas). */
export function rowRuns(mask: Uint8Array, w: number, h: number): { y0: number; y1: number }[] {
  const prof = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) s += mask[y * w + x];
    prof[y] = s;
  }
  const max = Math.max(1, ...prof);
  const on = (y: number) => prof[y] > max * 0.04;
  const runs: { y0: number; y1: number }[] = [];
  let y = 0;
  while (y < h) {
    if (!on(y)) {
      y++;
      continue;
    }
    const y0 = y;
    while (y < h && on(y)) y++;
    runs.push({ y0, y1: y });
  }
  // Junta faixas separadas por intervalos muito pequenos (acentos, pontos dos "i").
  const merged: { y0: number; y1: number }[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r.y0 - last.y1 < Math.max(2, (last.y1 - last.y0) * 0.25)) last.y1 = r.y1;
    else merged.push({ ...r });
  }
  const tallest = Math.max(1, ...merged.map((r) => r.y1 - r.y0));
  return merged.filter((r) => r.y1 - r.y0 > tallest * 0.35);
}

/** Dilatação quadrada (filtro de máximo separável). */
export function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    let run = -Infinity;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) run = x;
      if (x - run <= r) tmp[y * w + x] = 1;
    }
    run = Infinity;
    for (let x = w - 1; x >= 0; x--) {
      if (mask[y * w + x]) run = x;
      if (run - x <= r) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let run = -Infinity;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) run = y;
      if (y - run <= r) out[y * w + x] = 1;
    }
    run = Infinity;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) run = y;
      if (run - y <= r) out[y * w + x] = 1;
    }
  }
  return out;
}

/** Reamostra uma região da máscara para (tw x th) em tons de cinzento 0..1. */
export function resampleMask(mask: Uint8Array, w: number, region: Box, tw: number, th: number): Float32Array {
  const out = new Float32Array(tw * th);
  const rw = region.x1 - region.x0;
  const rh = region.y1 - region.y0;
  for (let y = 0; y < th; y++) {
    const sy0 = region.y0 + (y * rh) / th;
    const sy1 = region.y0 + ((y + 1) * rh) / th;
    for (let x = 0; x < tw; x++) {
      const sx0 = region.x0 + (x * rw) / tw;
      const sx1 = region.x0 + ((x + 1) * rw) / tw;
      let s = 0;
      let n = 0;
      for (let yy = Math.floor(sy0); yy < Math.max(Math.floor(sy0) + 1, Math.ceil(sy1)); yy++) {
        for (let xx = Math.floor(sx0); xx < Math.max(Math.floor(sx0) + 1, Math.ceil(sx1)); xx++) {
          s += mask[yy * w + xx] ?? 0;
          n++;
        }
      }
      out[y * tw + x] = n ? s / n : 0;
    }
  }
  return out;
}

/** Semelhança tipo IoU para máscaras em tons de cinzento. */
export function softIoU(a: Float32Array, b: Float32Array): number {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    inter += Math.min(a[i], b[i]);
    uni += Math.max(a[i], b[i]);
  }
  return uni ? inter / uni : 0;
}

export function blur3(a: Float32Array, w: number, h: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          s += a[yy * w + xx];
          n++;
        }
      }
      out[y * w + x] = s / n;
    }
  }
  return out;
}

export interface Component {
  box: Box;
  cx: number;
  cy: number;
  area: number;
}

/** Componentes ligados (≈ letras) com caixa e centro. */
export function components(mask: Uint8Array, w: number, h: number, conn8 = false): Component[] {
  const seen = new Uint8Array(mask.length);
  const out: Component[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    stack.length = 0;
    stack.push(i);
    seen[i] = 1;
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    let sx = 0;
    let sy = 0;
    let n = 0;
    while (stack.length) {
      const j = stack.pop()!;
      const x = j % w;
      const y = (j / w) | 0;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sx += x;
      sy += y;
      n++;
      if (x > 0 && mask[j - 1] && !seen[j - 1]) (seen[j - 1] = 1), stack.push(j - 1);
      if (x < w - 1 && mask[j + 1] && !seen[j + 1]) (seen[j + 1] = 1), stack.push(j + 1);
      if (y > 0 && mask[j - w] && !seen[j - w]) (seen[j - w] = 1), stack.push(j - w);
      if (y < h - 1 && mask[j + w] && !seen[j + w]) (seen[j + w] = 1), stack.push(j + w);
      if (conn8) {
        for (const d of [-w - 1, -w + 1, w - 1, w + 1]) {
          const q = j + d;
          if (q < 0 || q >= mask.length || !mask[q] || seen[q]) continue;
          const qx = q % w;
          if (Math.abs(qx - x) !== 1) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    out.push({ box: { x0, y0, x1: x1 + 1, y1: y1 + 1 }, cx: sx / n, cy: sy / n, area: n });
  }
  return out;
}

/** União das caixas dos componentes cujo centro cai na região. */
export function unionOf(comps: Component[], region: Box): Box | null {
  let b: Box | null = null;
  for (const c of comps) {
    if (c.cx < region.x0 || c.cx >= region.x1 || c.cy < region.y0 || c.cy >= region.y1) continue;
    b = b ? { x0: Math.min(b.x0, c.box.x0), y0: Math.min(b.y0, c.box.y0), x1: Math.max(b.x1, c.box.x1), y1: Math.max(b.y1, c.box.y1) } : { ...c.box };
  }
  return b;
}

/** Máscara só com os componentes cujo centro cai na região (para isolar uma linha/palavra). */
export function maskOf(comps: Component[], src: Uint8Array, w: number, region: Box): Uint8Array {
  const out = new Uint8Array(src.length);
  for (const c of comps) {
    if (c.cx < region.x0 || c.cx >= region.x1 || c.cy < region.y0 || c.cy >= region.y1) continue;
    for (let y = c.box.y0; y < c.box.y1; y++) for (let x = c.box.x0; x < c.box.x1; x++) if (src[y * w + x]) out[y * w + x] = 1;
  }
  return out;
}
