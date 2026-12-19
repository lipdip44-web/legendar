export type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec((hex ?? '').trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: RGB): string {
  const p = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${p(r)}${p(g)}${p(b)}`.toUpperCase();
}

/** Distância perceptual aproximada ("redmean"), rápida e boa o suficiente para isto. */
export function colorDist(a: RGB, b: RGB): number {
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db);
}

export function luminance([r, g, b]: RGB): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function saturation([r, g, b]: RGB): number {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
}

export interface Cluster {
  color: RGB;
  count: number;
}

/** k-means simples (k-means++ na inicialização) sobre uma amostra de píxeis. */
export function kmeans(pixels: RGB[], k: number, iterations = 12): Cluster[] {
  if (pixels.length === 0) return [];
  k = Math.min(k, pixels.length);
  const centers: RGB[] = [pixels[Math.floor(pixels.length / 2)]];
  // k-means++ determinístico: escolhe o píxel mais distante dos centros atuais.
  while (centers.length < k) {
    let best = pixels[0];
    let bestD = -1;
    for (let i = 0; i < pixels.length; i += 3) {
      const p = pixels[i];
      let d = Infinity;
      for (const c of centers) d = Math.min(d, colorDist(p, c));
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
    centers.push(best);
  }
  const assign = new Int32Array(pixels.length);
  for (let it = 0; it < iterations; it++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      let bi = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = colorDist(p, centers[c]);
        if (d < bd) {
          bd = d;
          bi = c;
        }
      }
      assign[i] = bi;
      const s = sums[bi];
      s[0] += p[0];
      s[1] += p[1];
      s[2] += p[2];
      s[3]++;
    }
    for (let c = 0; c < centers.length; c++) {
      const s = sums[c];
      if (s[3]) centers[c] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]];
    }
  }
  const counts = new Array(centers.length).fill(0);
  for (let i = 0; i < pixels.length; i++) counts[assign[i]]++;
  return centers.map((color, i) => ({ color, count: counts[i] })).sort((a, b) => b.count - a.count);
}

/**
 * Refina uma cor sugerida (pela IA) para a cor exata presente na imagem:
 * média dos píxeis próximos da sugestão.
 */
export function refineColor(pixels: RGB[], guess: RGB, radius = 70): RGB | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const p of pixels) {
    if (colorDist(p, guess) < radius) {
      r += p[0];
      g += p[1];
      b += p[2];
      n++;
    }
  }
  if (n < 12) return null;
  const mean: RGB = [r / n, g / n, b / n];
  // Segunda passagem mais apertada à volta da média, para ignorar o anti-aliasing.
  let r2 = 0;
  let g2 = 0;
  let b2 = 0;
  let n2 = 0;
  for (const p of pixels) {
    if (colorDist(p, mean) < radius * 0.5) {
      r2 += p[0];
      g2 += p[1];
      b2 += p[2];
      n2++;
    }
  }
  return n2 >= 8 ? [r2 / n2, g2 / n2, b2 / n2] : mean;
}

/** Arredonda cores quase puras (ex.: #FEFEFE → #FFFFFF) para valores limpos. */
export function snapColor(c: RGB): RGB {
  return c.map((v) => (v > 244 ? 255 : v < 12 ? 0 : v)) as RGB;
}
