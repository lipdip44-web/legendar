/**
 * Leitura de linhas de legenda com o PaddleOCR PP-OCRv5 (reconhecimento, ONNX no navegador).
 * Lê letras estilizadas (cores, contornos, sombras, fontes de máquina de escrever) muito
 * melhor do que o Tesseract. O modelo (~16 MB) é servido pelo próprio site e fica em cache.
 */
type Ort = typeof import('onnxruntime-web');
interface Rec {
  ort: Ort;
  session: import('onnxruntime-web').InferenceSession;
  chars: string[];
}

let recP: Promise<Rec> | null = null;

function loadRec(): Promise<Rec> {
  if (!recP) {
    recP = (async () => {
      const ort = (await import('onnxruntime-web/wasm')) as unknown as Ort;
      ort.env.wasm.numThreads = 1;
      const [model, dict] = await Promise.all([
        fetch('/ocr/ppocr-rec.onnx').then((r) => {
          if (!r.ok) throw new Error(`modelo OCR ${r.status}`);
          return r.arrayBuffer();
        }),
        fetch('/ocr/ppocr-dict.txt').then((r) => r.text()),
      ]);
      const d = dict.split('\n');
      if (d[d.length - 1] === '') d.pop();
      // Índice 0 = "vazio" (CTC); a primeira linha do dicionário não conta; o último é o espaço.
      const chars = ['', ...d.slice(1), ' '];
      const session = await ort.InferenceSession.create(new Uint8Array(model), { executionProviders: ['wasm'] });
      return { ort, session, chars };
    })().catch((e) => {
      recP = null;
      throw e;
    });
  }
  return recP;
}

/** Começa a descarregar o modelo em segundo plano. */
export function warmPpOcr() {
  void loadRec().catch(() => undefined);
}

export interface LineReading {
  text: string;
  conf: number;
  /** Palavras com confiança média e posição relativa (0..1) na largura lida */
  words: { text: string; conf: number; x0: number; x1: number }[];
}

const H = 48;

/** Lê uma linha de texto: a caixa (em píxeis) dentro da imagem RGBA. */
export async function readLine(img: { data: ArrayLike<number>; w: number; h: number }, box: { x0: number; y0: number; x1: number; y1: number }): Promise<LineReading | null> {
  const { ort, session, chars } = await loadRec();
  const x0 = Math.max(0, Math.floor(box.x0));
  const y0 = Math.max(0, Math.floor(box.y0));
  const w = Math.min(img.w, Math.ceil(box.x1)) - x0;
  const h = Math.min(img.h, Math.ceil(box.y1)) - y0;
  if (w < 4 || h < 4) return null;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const si = ((y + y0) * img.w + x + x0) * 4;
      const di = (y * w + x) * 4;
      rgba[di] = img.data[si];
      rgba[di + 1] = img.data[si + 1];
      rgba[di + 2] = img.data[si + 2];
      rgba[di + 3] = 255;
    }
  const nw = Math.max(16, Math.min(1600, Math.round((w * H) / h)));
  // Redimensiona com o canvas (bilinear) e normaliza para [-1, 1], ordem BGR (PaddleOCR).
  const src = new OffscreenCanvas(w, h);
  src.getContext('2d')!.putImageData(new ImageData(rgba, w, h), 0, 0);
  const dst = new OffscreenCanvas(nw, H);
  const dctx = dst.getContext('2d', { willReadFrequently: true })!;
  dctx.imageSmoothingQuality = 'high';
  dctx.drawImage(src, 0, 0, nw, H);
  const px = dctx.getImageData(0, 0, nw, H).data;
  const input = new Float32Array(3 * H * nw);
  for (let i = 0; i < H * nw; i++) {
    input[i] = px[i * 4 + 2] / 127.5 - 1;
    input[H * nw + i] = px[i * 4 + 1] / 127.5 - 1;
    input[2 * H * nw + i] = px[i * 4] / 127.5 - 1;
  }
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, H, nw]) });
  const t = out[session.outputNames[0]];
  const [, T, C] = t.dims as number[];
  const data = t.data as Float32Array;
  let prev = -1;
  const seq: { ch: string; p: number; t: number }[] = [];
  for (let s = 0; s < T; s++) {
    let bi = 0;
    let bv = -Infinity;
    const o = s * C;
    for (let c = 0; c < C; c++) if (data[o + c] > bv) { bv = data[o + c]; bi = c; }
    if (bi !== 0 && bi !== prev) seq.push({ ch: chars[bi] ?? '', p: bv, t: s / T });
    prev = bi;
  }
  if (!seq.length) return null;
  const text = seq.map((x) => x.ch).join('').replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const words: LineReading['words'] = [];
  let cur: typeof seq = [];
  const flush = () => {
    if (!cur.length) return;
    words.push({ text: cur.map((x) => x.ch).join(''), conf: cur.reduce((a, x) => a + x.p, 0) / cur.length, x0: cur[0].t, x1: cur[cur.length - 1].t + 1 / T });
    cur = [];
  };
  for (const x of seq) {
    if (x.ch === ' ' || /\s/.test(x.ch)) flush();
    else cur.push(x);
  }
  flush();
  const conf = seq.filter((x) => x.ch.trim()).reduce((a, x) => a + x.p, 0) / Math.max(1, seq.filter((x) => x.ch.trim()).length);
  return { text, conf, words };
}
