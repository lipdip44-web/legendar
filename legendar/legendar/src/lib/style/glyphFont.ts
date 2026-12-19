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

/**
 * Constrói a fonte. Devolve null se não houver letras suficientes para valer a pena.
 * capPx/xPx: alturas medidas no vídeo para a escala; pitch: avanço fixo se monoespaçada.
 */
export async function buildFontFromVideo(words: WordSample[], opts: { family: string; mono: boolean; wordGapPx?: number; onProgress?: (msg: string) => void }): Promise<BuiltFont | null> {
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
      const c = cut(g, bw);
      const list = samples.get(chars[i]) ?? [];
      list.push({ ...c, above: base - g.y0 });
      samples.set(chars[i], list);
      if (i > 0) {
        gaps.push(g.x0 - fit[i - 1].x1);
        pitches.push(g.x0 - fit[i - 1].x0);
      }
    }
  }
  if (samples.size < 5) return null;
  opts.onProgress?.(`A desenhar ${samples.size} letras a partir do vídeo…`);

  const med = (a: number[]) => {
    const b = a.slice().sort((x, y) => x - y);
    return b.length ? b[Math.floor(b.length / 2)] : 0;
  };
  // Escala: altura das maiúsculas/ascendentes vistas → 700 unidades.
  const tall = [...samples.entries()].filter(([c]) => TALLCAP.test(c)).flatMap(([, l]) => l.map((s) => s.above));
  const xs = [...samples.entries()].filter(([c]) => /[acemnorsuvwxz]/.test(c)).flatMap(([, l]) => l.map((s) => s.above));
  const capPx = tall.length ? med(tall) : xs.length ? med(xs) / 0.68 : 20;
  const unit = 700 / Math.max(4, capPx); // unidades por píxel
  const sb = Math.max(0, med(gaps)) / 2;
  const pitch = med(pitches);

  const opentype = await import('opentype.js');
  const glyphs = [new opentype.Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: new opentype.Path() })];
  const space = opts.mono ? pitch : opts.wordGapPx ? Math.max(opts.wordGapPx - 2 * sb, capPx * 0.25) : capPx * 0.35;
  glyphs.push(new opentype.Glyph({ name: 'space', unicode: 32, advanceWidth: Math.round(space * unit), path: new opentype.Path() }));
  let ascent = 0;
  let descent = 0;
  const U = 6; // ampliação antes de vetorizar
  for (const [ch, list] of samples) {
    const W = Math.round(med(list.map((s) => s.w)));
    const H = Math.round(med(list.map((s) => s.h)));
    const above = med(list.map((s) => s.above));
    // Média das amostras (alinhadas pela caixa) → forma limpa.
    const acc = new Float32Array(W * H);
    for (const s of list) {
      const r = resize(s.bmp, s.w, s.h, W, H);
      for (let i = 0; i < r.length; i++) acc[i] += r[i] / list.length;
    }
    const big = resize(acc, W, H, W * U, H * U);
    const loops = contours(big, W * U, H * U).map((l) => simplify(l, 0.9));
    const path = new opentype.Path();
    // Orientação: exteriores num sentido, buracos no outro (regra nonzero).
    const depth = loops.map((l, i) => loops.filter((o, j) => j !== i && Math.abs(area(o)) > Math.abs(area(l)) && inside(l[0], o)).length);
    loops.forEach((l, i) => {
      const outer = depth[i] % 2 === 0;
      let pts = l;
      // em coordenadas de ecrã (y para baixo), área > 0 = sentido horário.
      if ((area(pts) > 0) !== outer) pts = pts.slice().reverse();
      pts.forEach(([x, y], k) => {
        const fx = Math.round((x / U + sb) * unit);
        const fy = Math.round((above - y / U) * unit);
        if (k === 0) path.moveTo(fx, fy);
        else path.lineTo(fx, fy);
      });
      path.close();
    });
    ascent = Math.max(ascent, above * unit);
    descent = Math.max(descent, (H - above) * unit);
    const adv = opts.mono ? pitch : W + 2 * sb;
    glyphs.push(new opentype.Glyph({ name: `u${ch.codePointAt(0)!.toString(16)}`, unicode: ch.codePointAt(0)!, advanceWidth: Math.round(adv * unit), path }));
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
