/**
 * OCR gratuito no navegador (Tesseract), com os ficheiros servidos pelo próprio site.
 * Carrega só quando é preciso e reutiliza o mesmo worker.
 */
import type { Box } from './raster';

export interface OcrWord {
  text: string;
  conf: number;
  box: Box;
}

type TWorker = {
  recognize: (img: HTMLCanvasElement | OffscreenCanvas | Blob, opts?: object, out?: object) => Promise<{ data: { blocks?: OcrBlock[] | null } }>;
  setParameters: (p: Record<string, string>) => Promise<unknown>;
  terminate: () => Promise<unknown>;
};
type OcrBlock = { paragraphs: { lines: { words: { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] };

let workerP: Promise<TWorker> | null = null;

function getWorker(): Promise<TWorker> {
  if (!workerP) {
    workerP = (async () => {
      const T = await import('tesseract.js');
      const w = (await T.createWorker(['eng', 'por'], 1, {
        workerPath: '/ocr/worker.min.js',
        corePath: '/ocr/',
        langPath: '/ocr',
        gzip: true,
        workerBlobURL: false,
      })) as unknown as TWorker;
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })().catch((e) => {
      workerP = null;
      throw e;
    });
  }
  return workerP;
}

/** Pré-carrega o OCR em segundo plano (chamado quando se abre "Copiar estilo"). */
export function warmOcr() {
  void getWorker().catch(() => undefined);
}

/**
 * Lê uma imagem binária (texto preto em fundo branco). Devolve palavras com caixas
 * nas coordenadas da imagem recebida.
 */
let lastPsm = '6';
export async function ocrImage(img: HTMLCanvasElement | OffscreenCanvas, psm: '6' | '7' | '11' = '6'): Promise<OcrWord[]> {
  const w = await getWorker();
  if (psm !== lastPsm) {
    await w.setParameters({ tessedit_pageseg_mode: psm });
    lastPsm = psm;
  }
  const { data } = await w.recognize(img, {}, { blocks: true, text: false, hocr: false, tsv: false });
  const out: OcrWord[] = [];
  for (const b of data.blocks ?? [])
    for (const p of b.paragraphs)
      for (const l of p.lines)
        for (const wd of l.words) {
          const text = wd.text.trim();
          if (!text) continue;
          out.push({ text, conf: wd.confidence, box: { x0: wd.bbox.x0, y0: wd.bbox.y0, x1: wd.bbox.x1, y1: wd.bbox.y1 } });
        }
  return out;
}
