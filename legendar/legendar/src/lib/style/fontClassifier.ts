/**
 * Reconhecedor de fontes por rede neuronal (storia-ai/font-classify, ~3500 variantes do
 * Google Fonts, licença aberta). Corre no navegador (ONNX/WASM); o modelo (~64 MB) é
 * descarregado uma vez e fica guardado em cache.
 */
import { loadGoogleCatalog, findFont } from '../captions/fontCatalog';

const REPO_URL = 'https://huggingface.co/storia/font-classify-onnx/resolve/main';
// Nos testes (desenvolvimento) pode apontar para um modelo local.
const repo = () => (globalThis as { __fontModelRepo?: string }).__fontModelRepo || REPO_URL;
const CACHE = 'legendar-models-v1';
const SIZE_DEFAULT = 320;

export interface ClassifiedFont {
  family: string;
  weight: number;
  italic: boolean;
  prob: number;
}

type Ort = typeof import('onnxruntime-web');
interface Model {
  ort: Ort;
  session: import('onnxruntime-web').InferenceSession;
  classes: string[];
  size: number;
}

let modelP: Promise<Model> | null = null;

async function cachedFetch(url: string, onProgress?: (p: number) => void): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(url);
    if (hit) return await hit.arrayBuffer();
  } catch {
    cache = null;
  }
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok || !res.body) throw new Error(`Falha a descarregar o reconhecedor de fontes (${res.status})`);
  const total = Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (total) onProgress?.(got / total);
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const p of parts) {
    buf.set(p, o);
    o += p.length;
  }
  try {
    await cache?.put(url, new Response(buf.slice().buffer));
  } catch {
    // sem espaço: funciona na mesma, só não fica em cache
  }
  return buf.buffer;
}

/** Lê o model_config.yaml (lista simples de nomes) sem precisar de uma biblioteca de YAML. */
function parseConfig(text: string): { classes: string[]; size: number } {
  const size = Number(/^size:\s*(\d+)/m.exec(text)?.[1]) || SIZE_DEFAULT;
  const classes: string[] = [];
  const m = /^classnames:\s*\n((?:[ \t]*-.*\n?)+)/m.exec(text);
  if (m) for (const line of m[1].split('\n')) {
    const v = line.replace(/^[ \t]*-\s*/, '').trim().replace(/^['"]|['"]$/g, '');
    if (v) classes.push(v);
  }
  return { classes, size };
}

export function loadFontClassifier(onProgress?: (p: number) => void): Promise<Model> {
  if (!modelP) {
    modelP = (async () => {
      const ort = await import('onnxruntime-web/wasm');
      // Um só fio de execução: com vários, alguns navegadores ficam parados ao arrancar o motor.
      ort.env.wasm.numThreads = 1;
      const [cfgBuf, modelBuf] = await Promise.all([cachedFetch(`${repo()}/model_config.yaml`), cachedFetch(`${repo()}/model.onnx`, onProgress)]);
      const { classes, size } = parseConfig(new TextDecoder().decode(cfgBuf));
      if (!classes.length) throw new Error('Configuração do reconhecedor inválida');
      const session = await ort.InferenceSession.create(new Uint8Array(modelBuf), { executionProviders: ['wasm'] });
      return { ort: ort as unknown as Ort, session, classes, size };
    })().catch((e) => {
      modelP = null;
      throw e;
    });
  }
  return modelP;
}

const STYLE_W: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extralight|ultralight/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semibold|demibold/i, 600],
  [/extrabold|ultrabold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

let byKey: Map<string, string> | null = null;
async function familyIndex() {
  if (!byKey) {
    const defs = await loadGoogleCatalog();
    byKey = new Map(defs.map((d) => [d.family.replace(/[^a-z0-9]/gi, '').toLowerCase(), d.family]));
  }
  return byKey;
}

/** "AbhayaLibre-ExtraBold" → { family: "Abhaya Libre", weight: 800 } */
export async function classToFont(name: string): Promise<{ family: string; weight: number; italic: boolean } | null> {
  const idx = await familyIndex();
  const base = name.split('[')[0];
  const dash = base.lastIndexOf('-');
  const fam = dash > 0 ? base.slice(0, dash) : base;
  const style = dash > 0 ? base.slice(dash + 1) : 'Regular';
  const family = idx.get(fam.toLowerCase()) ?? idx.get(fam.replace(/(SC|Display|Text)$/, '').toLowerCase());
  if (!family) return null;
  let weight = 400;
  for (const [re, w] of STYLE_W) if (re.test(style)) {
    weight = w;
    break;
  }
  const italic = /italic/i.test(style);
  const def = findFont(family);
  if (def && !def.weights.includes(weight) && def.weights.length) weight = def.weights.reduce((b, w) => (Math.abs(w - weight) < Math.abs(b - weight) ? w : b), def.weights[0]);
  return { family, weight, italic };
}

/**
 * Classifica imagens de texto (escuro sobre claro, de preferência só a legenda) e devolve
 * as fontes mais prováveis (média das probabilidades entre imagens).
 */
export async function classifyFont(images: (HTMLCanvasElement | OffscreenCanvas)[], topK = 40, onProgress?: (p: number) => void, onStage?: (msg: string) => void): Promise<ClassifiedFont[]> {
  const model = await loadFontClassifier((p) => {
    onProgress?.(p);
    if (p >= 1) onStage?.('A preparar o reconhecedor de fontes…');
  });
  onStage?.('A reconhecer a fonte com a rede neuronal…');
  const { ort, session, classes, size } = model;
  const acc = new Float32Array(classes.length);
  let n = 0;
  for (const im of images) {
    const input = toTensorData(im, size);
    const feeds: Record<string, import('onnxruntime-web').Tensor> = {};
    feeds[session.inputNames[0] ?? 'input'] = new ort.Tensor('float32', input, [1, 3, size, size]);
    const out = await session.run(feeds);
    await new Promise((r) => setTimeout(r, 0)); // deixa a página respirar entre imagens
    const logits = out[session.outputNames[0]].data as Float32Array;
    let mx = -Infinity;
    for (let i = 0; i < logits.length; i++) mx = Math.max(mx, logits[i]);
    let sum = 0;
    const p = new Float32Array(logits.length);
    for (let i = 0; i < logits.length; i++) sum += p[i] = Math.exp(logits[i] - mx);
    for (let i = 0; i < Math.min(p.length, acc.length); i++) acc[i] += p[i] / sum;
    n++;
  }
  const order = [...acc.keys()].sort((a, b) => acc[b] - acc[a]).slice(0, topK * 2);
  const out: ClassifiedFont[] = [];
  const seen = new Set<string>();
  for (const i of order) {
    const f = await classToFont(classes[i]);
    if (!f) continue;
    const k = `${f.family}|${f.weight}|${f.italic}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ ...f, prob: acc[i] / Math.max(1, n) });
    if (out.length >= topK) break;
  }
  return out;
}

/** ResizeWithPad (fundo branco, centrado) + normalização ImageNet, em NCHW. */
function toTensorData(src: HTMLCanvasElement | OffscreenCanvas, size: number): Float32Array {
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size, size);
  const sw = Math.min(1024, src.width);
  const sh = Math.min(1024, src.height);
  const k = size / Math.max(sw, sh);
  const w = Math.round(sw * k);
  const h = Math.round(sh * k);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, sw, sh, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
  const px = ctx.getImageData(0, 0, size, size).data;
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const out = new Float32Array(3 * size * size);
  const plane = size * size;
  for (let i = 0; i < plane; i++) {
    for (let ch = 0; ch < 3; ch++) out[ch * plane + i] = (px[i * 4 + ch] / 255 - mean[ch]) / std[ch];
  }
  return out;
}
