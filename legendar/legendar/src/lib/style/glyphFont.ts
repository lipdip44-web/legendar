/**
 * Cria uma fonte verdadeira (OpenType) a partir das letras do próprio vídeo, para quando a
 * fonte original não existe no Google Fonts. Cada letra vista é recortada, as várias amostras
 * da mesma letra são sobrepostas (média → menos ruído da compressão), o contorno é vetorizado
 * com precisão de sub-píxel e guardado como glifo. Letras que nunca apareceram vêm da fonte
 * mais parecida (o navegador usa-a automaticamente como reserva).
 */
import type { Box } from './raster';

export interface WordSample {
  /** máscara binária 0/1 da linha */
  mask: Uint8Array;
  w: number;
  /** caixa da palavra dentro da máscara */
  box: Box;
  text: string;
}

export interface BuiltFont {
  data: ArrayBuffer;
  chars: string;
  /** letras recortadas com sucesso / letras vistas */
  coverage: number;
}

interface Group {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  pixels: number[];
  area: number;
}

const DESC = new Set([...'gjpqyçÇ,;']);
const TALLCAP = /[A-ZÀ-Ýbdfhklt0-9]/;

/** Rotula as letras (componentes 8-ligados) dentro da caixa da palavra. */
function wordGroups(s: WordSample): Group[] {
  const { mask, w, box } = s;
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  const lab = new Int32Array(bw * bh).fill(-1);
  const comps: Group[] = [];
  const stack: number[] = [];
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x;
      if (lab[i] >= 0 || !mask[(y + box.y0) * w + x + box.x0]) continue;
      const g: Group = { x0: x, x1: x + 1, y0: y, y1: y + 1, pixels: [], area: 0 };
      const id = comps.length;
      lab[i] = id;
      stack.push(i);
      while (stack.length) {
        const j = stack.pop()!;
        const jx = j % bw;
        const jy = (j / bw) | 0;
        g.pixels.push(j);
        g.area++;
        if (jx < g.x0) g.x0 = jx;
        if (jx + 1 > g.x1) g.x1 = jx + 1;
        if (jy < g.y0) g.y0 = jy;
        if (jy + 1 > g.y1) g.y1 = jy + 1;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = jx + dx;
            const ny = jy + dy;
            if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
            const q = ny * bw + nx;
            if (lab[q] >= 0 || !mask[(ny + box.y0) * w + nx + box.x0]) continue;
            lab[q] = id;
            stack.push(q);
          }
      }
      comps.push(g);
    }
  const big = comps.filter((c) => c.area >= 4);
  if (!big.length) return [];
  big.sort((a, b) => a.x0 - b.x0);
  const medA = big.map((c) => c.area).sort((a, b) => a - b)[Math.floor(big.length / 2)];
  // Junta pedaços da mesma letra (pingo do i, acentos, cedilha): sobreposição horizontal.
  const out: Group[] = [];
  for (const c of big) {
    const last = out[out.length - 1];
    const ov = last ? Math.min(last.x1, c.x1) - Math.max(last.x0, c.x0) : -1;
    const small = c.area < medA * 0.22 || (last && last.area < medA * 0.22);
    if (last && (ov >= Math.min(last.x1 - last.x0, c.x1 - c.x0) * 0.5 || (small && ov > 0))) {
      last.x0 = Math.min(last.x0, c.x0);
      last.x1 = Math.max(last.x1, c.x1);
      last.y0 = Math.min(last.y0, c.y0);
      last.y1 = Math.max(last.y1, c.y1);
      last.pixels.push(...c.pixels);
      last.area += c.area;
    } else out.push({ ...c, pixels: c.pixels.slice() });
  }
  return out;
}

/** Ajusta o número de grupos ao número de letras (letras coladas / partidas). */
function fitGroups(gs: Group[], n: number, bw: number): Group[] | null {
  const g = gs.slice();
  let guard = 0;
  while (g.length < n && guard++ < 6) {
    // Letras coladas: parte o grupo mais largo na coluna com menos tinta.
    const medW = g.map((x) => x.x1 - x.x0).sort((a, b) => a - b)[Math.floor(g.length / 2)];
    let wi = 0;
    for (let i = 1; i < g.length; i++) if (g[i].x1 - g[i].x0 > g[wi].x1 - g[wi].x0) wi = i;
    const t = g[wi];
    if (t.x1 - t.x0 < medW * 1.5) return null;
    const cols = new Array(t.x1 - t.x0).fill(0);
    for (const p of t.pixels) cols[(p % bw) - t.x0]++;
    const lo = Math.floor(cols.length * 0.3);
    const hi = Math.ceil(cols.length * 0.7);
    let cut = lo;
    for (let x = lo; x < hi; x++) if (cols[x] < cols[cut]) cut = x;
    const a: Group = { x0: t.x0, x1: t.x0 + cut, y0: 1e9, y1: -1, pixels: [], area: 0 };
    const b: Group = { x0: t.x0 + cut, x1: t.x1, y0: 1e9, y1: -1, pixels: [], area: 0 };
    for (const p of t.pixels) {
      const x = p % bw;
      const y = (p / bw) | 0;
      const d = x < t.x0 + cut ? a : b;
      d.pixels.push(p);
      d.area++;
      d.y0 = Math.min(d.y0, y);
      d.y1 = Math.max(d.y1, y + 1);
    }
    if (!a.area || !b.area) return null;
    g.splice(wi, 1, a, b);
  }
  if (g.length !== n) return null;
  return g;
}

/** Caracteres feitos de várias partes (pontos, acentos, cedilha…). */
const MULTI = /[ijàáâãäèéêëìíîïòóôõöùúûüçñÀ-ÖØ-Ýß!?¡¿;:%"'=÷…«»“”]/;

/**
 * Letra de uma só peça: fica só com a peça principal e o que estiver à mesma altura
 * (tira pontos ou acentos de letras vizinhas que ficaram agarrados).
 */
function mainOnly(c: { bmp: Float32Array; w: number; h: number }, multi = false) {
  const { bmp, w, h } = c;
  const lab = new Int32Array(w * h).fill(-1);
  const comps: { y0: number; y1: number; n: number; px: number[] }[] = [];
  for (let s0 = 0; s0 < w * h; s0++) {
    if (!bmp[s0] || lab[s0] >= 0) continue;
    const id = comps.length;
    const comp = { y0: h, y1: 0, n: 0, px: [] as number[] };
    const st = [s0];
    lab[s0] = id;
    while (st.length) {
      const j = st.pop()!;
      const x = j % w;
      const y = (j / w) | 0;
      comp.px.push(j);
      comp.n++;
      if (y < comp.y0) comp.y0 = y;
      if (y + 1 > comp.y1) comp.y1 = y + 1;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const k = ny * w + nx;
          if (bmp[k] && lab[k] < 0) {
            lab[k] = id;
            st.push(k);
          }
        }
    }
    comps.push(comp);
  }
  if (comps.length <= 1) return c;
  const main = comps.reduce((a, b) => (b.n > a.n ? b : a));
  const minN = Math.max(3, main.n * 0.025); // pontinhos de ruído
  const keep = comps.filter((k) => k === main || (k.n >= minN && (multi || Math.min(k.y1, main.y1) - Math.max(k.y0, main.y0) >= (k.y1 - k.y0) * 0.5)));
  if (keep.length === comps.length) return c;
  // Recorta de novo à volta das peças que ficam.
  let x0 = w, x1 = 0, y0 = h, y1 = 0;
  for (const k of keep) for (const j of k.px) { const x = j % w, y = (j / w) | 0; if (x < x0) x0 = x; if (x + 1 > x1) x1 = x + 1; if (y < y0) y0 = y; if (y + 1 > y1) y1 = y + 1; }
  const nw = x1 - x0, nh = y1 - y0;
  const out = new Float32Array(nw * nh);
  for (const k of keep) for (const j of k.px) out[(((j / w) | 0) - y0) * nw + (j % w) - x0] = 1;
  return { bmp: out, w: nw, h: nh, dy: y0 };
}

interface Sample {
  bmp: Float32Array;
  w: number;
  h: number;
  /** topo acima da linha de base (px) */
  above: number;
}

/** Recorta o glifo (só os seus píxeis) num bitmap. */
function cut(g: Group, bw: number): { bmp: Float32Array; w: number; h: number } {
  const w = g.x1 - g.x0;
  const h = g.y1 - g.y0;
  const bmp = new Float32Array(w * h);
  for (const p of g.pixels) {
    const x = (p % bw) - g.x0;
    const y = ((p / bw) | 0) - g.y0;
    bmp[y * w + x] = 1;
  }
  return { bmp, w, h };
}

function resize(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const fy = ((y + 0.5) * sh) / dh - 0.5;
    const y0 = Math.max(0, Math.floor(fy));
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = Math.min(1, Math.max(0, fy - y0));
    for (let x = 0; x < dw; x++) {
      const fx = ((x + 0.5) * sw) / dw - 0.5;
      const x0 = Math.max(0, Math.floor(fx));
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = Math.min(1, Math.max(0, fx - x0));
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * dw + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** Contornos ao nível 0.5 (marching squares), com precisão de sub-píxel. */
function contours(f: Float32Array, w: number, h: number): [number, number][][] {
  // Margem de 1 píxel a zero, para os contornos fecharem sempre.
  const W = w + 2;
  const H = h + 2;
  const g = new Float32Array(W * H);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[(y + 1) * W + x + 1] = f[y * w + x];
  const L = 0.5;
  const key = (x: number, y: number, e: number) => (y * W + x) * 4 + e; // e: 0 topo,1 dir,2 baixo,3 esq
  const pt = (x: number, y: number, e: number): [number, number] => {
    const v = (xx: number, yy: number) => g[yy * W + xx];
    if (e === 0) return [x + (L - v(x, y)) / (v(x + 1, y) - v(x, y) || 1e-6), y];
    if (e === 1) return [x + 1, y + (L - v(x + 1, y)) / (v(x + 1, y + 1) - v(x + 1, y) || 1e-6)];
    if (e === 2) return [x + (L - v(x, y + 1)) / (v(x + 1, y + 1) - v(x, y + 1) || 1e-6), y + 1];
    return [x, y + (L - v(x, y)) / (v(x, y + 1) - v(x, y) || 1e-6)];
  };
  // Segmentos por célula (orientados com o interior à esquerda).
  const next = new Map<number, number>();
  for (let y = 0; y < H - 1; y++)
    for (let x = 0; x < W - 1; x++) {
      const a = g[y * W + x] >= L ? 1 : 0;
      const b = g[y * W + x + 1] >= L ? 1 : 0;
      const c = g[(y + 1) * W + x + 1] >= L ? 1 : 0;
      const d = g[(y + 1) * W + x] >= L ? 1 : 0;
      const code = (a << 3) | (b << 2) | (c << 1) | d;
      const segs: [number, number][] = [];
      switch (code) {
        case 1: segs.push([3, 2]); break;
        case 2: segs.push([2, 1]); break;
        case 3: segs.push([3, 1]); break;
        case 4: segs.push([1, 0]); break;
        case 5: segs.push([3, 0], [1, 2]); break;
        case 6: segs.push([2, 0]); break;
        case 7: segs.push([3, 0]); break;
        case 8: segs.push([0, 3]); break;
        case 9: segs.push([0, 2]); break;
        case 10: segs.push([0, 1], [2, 3]); break;
        case 11: segs.push([0, 1]); break;
        case 12: segs.push([1, 3]); break;
        case 13: segs.push([1, 2]); break;
        case 14: segs.push([2, 3]); break;
      }
      for (const [e0, e1] of segs) {
        // Converte a aresta da célula na aresta partilhada (chave única).
        const ek = (e: number) => (e === 0 ? key(x, y, 0) : e === 1 ? key(x + 1, y, 3) : e === 2 ? key(x, y + 1, 0) : key(x, y, 3));
        next.set(ek(e0), ek(e1));
      }
    }
  const loops: [number, number][][] = [];
  const seen = new Set<number>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const loop: [number, number][] = [];
    let k = start;
    let guard = 0;
    while (!seen.has(k) && guard++ < 100000) {
      seen.add(k);
      const e = k % 4;
      const cell = (k - e) / 4;
      const x = cell % W;
      const y = (cell / W) | 0;
      const p = pt(x, y, e);
      loop.push([p[0] - 1, p[1] - 1]);
      const n = next.get(k);
      if (n === undefined) break;
      k = n;
    }
    if (loop.length >= 6) loops.push(loop);
  }
  return loops;
}

/** Simplificação Ramer–Douglas–Peucker (laço fechado). */
function simplify(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 8) return pts;
  const rdp = (a: number, b: number, out: [number, number][]) => {
    let md = 0;
    let mi = -1;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > md) {
        md = d;
        mi = i;
      }
    }
    if (md > eps && mi > 0) {
      rdp(a, mi, out);
      rdp(mi, b, out);
    } else out.push(pts[b]);
  };
  const half = Math.floor(pts.length / 2);
  const out: [number, number][] = [pts[0]];
  rdp(0, half, out);
  const tail: [number, number][] = [];
  const ext = [...pts.slice(half), pts[0]];
  const saved = pts;
  pts = ext;
  rdp(0, ext.length - 1, tail);
  pts = saved;
  out.push(...tail.slice(0, -1));
  return out;
}

function area(p: [number, number][]) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i];
    const [x1, y1] = p[(i + 1) % p.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

function inside(pt: [number, number], poly: [number, number][]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Desfoque 3×3 (núcleo 1-2-1), suaviza o "serrilhado" da máscara do vídeo. */
function blur121(src: Float32Array, w: number, h: number, passes = 1): Float32Array {
  let a = src;
  for (let p = 0; p < passes; p++) {
    const t = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const l = a[y * w + Math.max(0, x - 1)];
        const r = a[y * w + Math.min(w - 1, x + 1)];
        t[y * w + x] = (l + 2 * a[y * w + x] + r) / 4;
      }
    const o = new Float32Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = t[Math.max(0, y - 1) * w + x];
        const d = t[Math.min(h - 1, y + 1) * w + x];
        o[y * w + x] = (u + 2 * t[y * w + x] + d) / 4;
      }
    a = o;
  }
  return a;
}

/** Suavização de Chaikin (laço fechado): tira os degraus dos píxeis. */
function chaikin(p: [number, number][], it = 2): [number, number][] {
  let pts = p;
  for (let k = 0; k < it; k++) {
    const out: [number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x0, y0] = pts[i];
      const [x1, y1] = pts[(i + 1) % pts.length];
      out.push([0.75 * x0 + 0.25 * x1, 0.75 * y0 + 0.25 * y1], [0.25 * x0 + 0.75 * x1, 0.25 * y0 + 0.75 * y1]);
    }
    pts = out;
  }
  return pts;
}

/** Bitmap (0..1) → laços vetoriais limpos, em píxeis do bitmap original. */
/** Máximo/mínimo 3×3. */
export function morph3(src: Float32Array, w: number, h: number, max: boolean): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = max ? 0 : 1;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          const q = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx];
          v = max ? Math.max(v, q) : Math.min(v, q);
        }
      out[y * w + x] = v;
    }
  return out;
}

function vectorize(bmp: Float32Array, w: number, h: number, smooth: boolean): [number, number][][] {
  const U = smooth ? 6 : 2;
  let src: Float32Array = bmp;
  if (smooth) {
    // Tapa falhas de 1 px nas junções (píxel vazio entre dois cheios), sem fechar os olhos das letras.
    src = Float32Array.from(bmp);
    const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : bmp[y * w + x]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (bmp[y * w + x] >= 0.5) continue;
        const hz = Math.min(at(x - 1, y), at(x + 1, y));
        const vt = Math.min(at(x, y - 1), at(x, y + 1));
        const d1 = Math.min(at(x - 1, y - 1), at(x + 1, y + 1));
        const d2 = Math.min(at(x + 1, y - 1), at(x - 1, y + 1));
        const v = Math.max(hz, vt, d1, d2);
        if (v >= 0.5) src[y * w + x] = Math.max(src[y * w + x], v * 0.9);
      }
    src = blur121(src, w, h, 1);
  }
  let big = resize(src, w, h, w * U, h * U);
  if (smooth) big = blur121(big, w * U, h * U, 3);
  const loops = contours(big, w * U, h * U).map((l) => (smooth ? simplify(chaikin(simplify(l, 0.6), 2), 0.8) : simplify(l, 0.5)));
  const maxA = Math.max(0, ...loops.map((l) => Math.abs(area(l))));
  return loops
    .filter((l) => Math.abs(area(l)) > Math.max(U * U * 0.8, maxA * 0.02))
    .map((l) => l.map(([x, y]) => [x / U, y / U] as [number, number]));
}

/** Junta laços a um caminho OpenType com a orientação certa (exteriores/buracos). */
function addLoops(path: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; close(): void }, loops: [number, number][][], map: (x: number, y: number) => [number, number]) {
  const depth = loops.map((l, i) => loops.filter((o, j) => j !== i && Math.abs(area(o)) > Math.abs(area(l)) && inside(l[0], o)).length);
  loops.forEach((l, i) => {
    const outer = depth[i] % 2 === 0;
    let pts = l;
    if ((area(pts) > 0) !== outer) pts = pts.slice().reverse();
    pts.forEach(([x, y], k) => {
      const [fx, fy] = map(x, y);
      if (k === 0) path.moveTo(Math.round(fx), Math.round(fy));
      else path.lineTo(Math.round(fx), Math.round(fy));
    });
    path.close();
  });
}

/** Letras e sinais que a fonte criada deve ter (as que não aparecem vêm da fonte de reserva). */
const FULL_SET = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789áàâãäéèêëíìîïóòôõöúùûüçñæøåÁÀÂÃÉÊÍÓÔÕÚÇÑÆØÅ.,;:!?¡¿\'"«»“”‘’-–—()[]%&@#/+*=$€'];
const ACCENT_BASE: Record<string, string> = Object.fromEntries(
  [...'áàâãäéèêëíìîïóòôõöúùûüñåÁÀÂÃÉÊÍÓÔÕÚÑÅ'].map((c) => [c, c.normalize('NFD')[0]]),
);

interface Fallback {
  family: string;
  weight: number;
  italic: boolean;
}

/** Desenha uma letra da fonte de reserva (já carregada no navegador) num bitmap. */
function renderFallback(ch: string, fb: Fallback, size: number) {
  const pad = Math.ceil(size * 0.6);
  const c = new OffscreenCanvas(Math.ceil(size * 2.2) + pad * 2, Math.ceil(size * 2) + pad);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  x.font = `${fb.italic ? 'italic ' : ''}${fb.weight} ${size}px "${fb.family}"`;
  x.fillStyle = '#fff';
  x.textBaseline = 'alphabetic';
  const base = Math.round(size * 1.35);
  x.fillText(ch, pad, base);
  const adv = x.measureText(ch).width;
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const bmp = new Float32Array(c.width * c.height);
  for (let i = 0; i < bmp.length; i++) bmp[i] = d[i * 4 + 3] / 255;
  return { bmp, w: c.width, h: c.height, pad, base, adv };
}

/** Altura da tinta de um carácter na fonte de reserva (px, a um dado tamanho). */
function fbHeight(ch: string, fb: Fallback, size: number) {
  const c = new OffscreenCanvas(8, 8).getContext('2d')!;
  c.font = `${fb.italic ? 'italic ' : ''}${fb.weight} ${size}px "${fb.family}"`;
  return c.measureText(ch).actualBoundingBoxAscent;
}

/**
 * Constrói a fonte. Devolve null se não houver letras suficientes para valer a pena.
 * As letras que não aparecem no vídeo são desenhadas com a fonte mais parecida, à mesma
 * escala (altura x igual), e os acentos são postos sobre as letras do vídeo.
 */
export async function buildFontFromVideo(
  words: WordSample[],
  opts: { family: string; mono: boolean; wordGapPx?: number; fallback?: Fallback; onProgress?: (msg: string) => void },
): Promise<BuiltFont | null> {
  const samples = new Map<string, Sample[]>();
  const gaps: number[] = [];
  const pitches: number[] = [];
  let seen = 0;
  for (const s of words) {
    const chars = [...s.text].filter((c) => c.trim());
    if (chars.length < 1 || chars.length > 18) continue;
    seen += chars.length;
    const bw = s.box.x1 - s.box.x0;
    const gs = wordGroups(s);
    const fit = fitGroups(gs, chars.length, bw);
    if (!fit) continue;
    // Linha de base: base mediana das letras sem descendente.
    const bases = fit.filter((_g, i) => !DESC.has(chars[i])).map((g) => g.y1);
    if (!bases.length) continue;
    const base = bases.sort((a, b) => a - b)[Math.floor(bases.length / 2)];
    for (let i = 0; i < fit.length; i++) {
      const g = fit[i];
      const c = mainOnly(cut(g, bw), MULTI.test(chars[i]));
      const list = samples.get(chars[i]) ?? [];
      list.push({ bmp: c.bmp, w: c.w, h: c.h, above: base - g.y0 - ((c as { dy?: number }).dy ?? 0) });
      samples.set(chars[i], list);
      if (i > 0) {
        gaps.push(g.x0 - fit[i - 1].x1);
        pitches.push((g.x0 + g.x1 - fit[i - 1].x0 - fit[i - 1].x1) / 2);
      }
    }
  }
  if (samples.size < 5) return null;
  if (import.meta.env.DEV) (globalThis as unknown as { __gs?: unknown }).__gs = Object.fromEntries(samples);
  opts.onProgress?.(`A desenhar ${samples.size} letras a partir do vídeo…`);

  const med = (a: number[]) => {
    const b = a.slice().sort((x, y) => x - y);
    return b.length ? b[Math.floor(b.length / 2)] : 0;
  };
  // Escala: altura das maiúsculas/ascendentes vistas → 700 unidades.
  const tall = [...samples.entries()].filter(([c]) => TALLCAP.test(c)).flatMap(([, l]) => l.map((s) => s.above));
  const xs = [...samples.entries()].filter(([c]) => /[acemnorsuvwxz]/.test(c)).flatMap(([, l]) => l.map((s) => s.above));
  const xPx = xs.length ? med(xs) : 0;
  const capPx = tall.length ? med(tall) : xPx ? xPx / 0.68 : 20;
  const unit = 700 / Math.max(4, capPx); // unidades por píxel
  const sb = Math.max(0, med(gaps)) / 2;
  // Monoespaçada? (o passo entre letras quase não varia)
  const pitch = med(pitches);
  const pm = pitches.length ? pitches.reduce((a, b) => a + b, 0) / pitches.length : 0;
  const psd = pitches.length ? Math.sqrt(pitches.reduce((a, b) => a + (b - pm) ** 2, 0) / pitches.length) : 1;
  const mono = opts.mono || (pitches.length >= 12 && pm > 0 && psd / pm < 0.1);

  const opentype = await import('opentype.js');
  const glyphs = [new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: new opentype.Path() })];
  const space = mono ? pitch : opts.wordGapPx ? Math.max(opts.wordGapPx - 2 * sb, capPx * 0.25) : capPx * 0.35;
  glyphs.push(new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: Math.round(space * unit), path: new opentype.Path() }));
  let ascent = 0;
  let descent = 0;

  // Proporção (largura/altura) de cada letra na fonte de reserva, para apanhar recortes errados.
  const fbAr = (ch: string): number | null => {
    if (!opts.fallback) return null;
    try {
      const r = renderFallback(ch, opts.fallback, 80);
      let x0 = r.w, x1 = -1, y0 = r.h, y1 = -1;
      for (let y = 0; y < r.h; y++) for (let x = 0; x < r.w; x++) if (r.bmp[y * r.w + x] > 0.5) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      return x1 >= x0 ? (x1 - x0 + 1) / (y1 - y0 + 1) : null;
    } catch {
      return null;
    }
  };
  const iou = (a: Float32Array, b: Float32Array) => {
    let i = 0, u = 0;
    for (let k = 0; k < a.length; k++) {
      const x = a[k] >= 0.5, y = b[k] >= 0.5;
      if (x && y) i++;
      if (x || y) u++;
    }
    return u ? i / u : 0;
  };

  // Letras do vídeo: média das amostras boas → bitmap limpo → contorno suave.
  const made = new Map<string, { acc: Float32Array; W: number; H: number; above: number }>();
  for (const [ch, all] of samples) {
    // 1. Fora as amostras com proporção ou altura muito diferentes das outras (recortes errados).
    let list = all;
    if (list.length >= 3) {
      const mAr = med(list.map((s) => s.w / s.h));
      const mAb = med(list.map((s) => s.above));
      list = list.filter((s) => Math.abs(Math.log(s.w / s.h / mAr)) < 0.22 && Math.abs(s.above - mAb) < capPx * 0.18);
      if (!list.length) continue;
    }
    // 1b. Altura plausível: letras pequenas (a, c, e, m, n, o, u…) têm a altura x; altas (b, d, h,
    //     maiúsculas) a altura das maiúsculas. Um recorte muito diferente é um erro de leitura.
    {
      const hMed = med(list.map((s) => s.h));
      const abMed = med(list.map((s) => s.above));
      if (/^[acemnorsuvwxz]$/.test(ch) && xPx && (Math.abs(Math.log(abMed / xPx)) > 0.3 || hMed < xPx * 0.7)) continue;
      if (/^[A-Zbdhklt]$/.test(ch) && capPx && Math.abs(Math.log(abMed / capPx)) > 0.3) continue;
    }
    // 2. Comparada com a mesma letra na fonte de reserva: uma proporção muito diferente indica
    //    letras coladas ou cortadas → usa a reserva.
    const ar0 = med(list.map((s) => s.w / s.h));
    const ref = fbAr(ch);
    if (ref && Math.abs(Math.log(ar0 / ref)) > Math.log(1.55)) continue;
    const W = Math.round(med(list.map((s) => s.w)));
    const H = Math.round(med(list.map((s) => s.h)));
    const above = med(list.map((s) => s.above));
    const rs = list.map((s) => resize(s.bmp, s.w, s.h, W, H));
    const mean = (xs: Float32Array[]) => {
      const a = new Float32Array(W * H);
      for (const r of xs) for (let i = 0; i < r.length; i++) a[i] += r[i] / xs.length;
      return a;
    };
    let acc = mean(rs);
    // 3. Fora as amostras que não se parecem com a média (palavra mal lida).
    if (rs.length >= 3) {
      const good = rs.filter((r) => iou(r, acc) >= 0.55);
      if (good.length >= Math.ceil(rs.length / 2)) acc = mean(good);
    }
    made.set(ch, { acc, W, H, above });
    const path = new opentype.Path();
    const left = mono ? (pitch - W) / 2 : sb;
    addLoops(path, vectorize(acc, W, H, true), (x, y) => [(x + left) * unit, (above - y) * unit]);
    ascent = Math.max(ascent, above * unit);
    descent = Math.max(descent, (H - above) * unit);
    const adv = mono ? pitch : W + 2 * sb;
    glyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0)!.toString(16)}`, unicode: ch.codePointAt(0)!, advanceWidth: Math.round(adv * unit), path }));
  }

  // Letras que faltam: da fonte mais parecida, à escala do vídeo (mesma altura x / maiúscula).
  let synth = 0;
  const fb = opts.fallback;
  if (fb) {
    try {
      const S = 160;
      const fbX = fbHeight('x', fb, S);
      const fbCap = fbHeight('H', fb, S);
      // px do vídeo por px da reserva
      const k = xPx && fbX ? xPx / fbX : capPx / Math.max(1, fbCap);
      const fbPitch = mono ? pitch : 0;
      for (const ch of FULL_SET) {
        if (made.has(ch)) continue;
        const r = renderFallback(ch, fb, S);
        let loops = vectorize(r.bmp, r.w, r.h, false);
        if (!loops.length) continue;
        const path = new opentype.Path();
        const baseCh = ACCENT_BASE[ch];
        const vid = baseCh ? made.get(baseCh) : undefined;
        if (vid) {
          // Acento da reserva + letra do vídeo.
          const rb = renderFallback(baseCh, fb, S);
          let topBase = rb.h;
          for (let y = 0; y < rb.h && topBase === rb.h; y++) for (let x = 0; x < rb.w; x++) if (rb.bmp[y * rb.w + x] > 0.5) { topBase = y; break; }
          loops = loops.filter((l) => Math.max(...l.map((p) => p[1])) < topBase - 1);
          // Centro horizontal: alinha o acento ao centro da letra do vídeo.
          let minX = Infinity, maxX = -Infinity;
          for (let y = 0; y < rb.h; y++) for (let x = 0; x < rb.w; x++) if (rb.bmp[y * rb.w + x] > 0.5) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
          const fbCenter = (minX + maxX) / 2;
          const vLeft = mono ? (pitch - vid.W) / 2 : sb;
          const vidCenter = vid.W / 2 + vLeft;
          const vidTop = vid.above;
          const fbTop = (r.base - topBase) * k;
          addLoops(path, vectorize(vid.acc, vid.W, vid.H, true), (x, y) => [(x + vLeft) * unit, (vid.above - y) * unit]);
          addLoops(path, loops, (x, y) => [((x - fbCenter) * k + vidCenter) * unit, ((r.base - y) * k - fbTop + vidTop) * unit]);
          const adv = mono ? pitch : vid.W + 2 * sb;
          glyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0)!.toString(16)}`, unicode: ch.codePointAt(0)!, advanceWidth: Math.round(adv * unit), path }));
        } else {
          const offX = mono ? (pitch - r.adv * k) / 2 : 0;
          addLoops(path, loops, (x, y) => [((x - r.pad) * k + offX) * unit, (r.base - y) * k * unit]);
          const adv = mono ? fbPitch : r.adv * k;
          glyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0)!.toString(16)}`, unicode: ch.codePointAt(0)!, advanceWidth: Math.round(adv * unit), path }));
        }
        synth++;
        if (synth % 20 === 0) await new Promise((res) => setTimeout(res, 0));
      }
    } catch (e) {
      console.warn('Sem letras de reserva', e);
    }
  }
  // O nome PostScript (dentro do CFF) só pode ter letras ASCII, sem espaços: senão o navegador recusa a fonte.
  const ps = `LegendarVideo${Math.random().toString(36).slice(2, 8)}`;
  const font = new opentype.Font({
    familyName: opts.family,
    styleName: 'Regular',
    postScriptName: ps,
    unitsPerEm: 1000,
    ascender: Math.round(Math.max(ascent, 760)),
    descender: -Math.round(Math.max(descent, 220)),
    glyphs,
  });
  return { data: font.toArrayBuffer(), chars: [...samples.keys()].join(''), coverage: seen ? [...samples.values()].reduce((n, l) => n + l.length, 0) / seen : 0 };
}
