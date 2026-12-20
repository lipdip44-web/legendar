// Copia o OCR (Tesseract) e os dados de idioma para public/ocr, para não depender de CDNs.
import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public/ocr');
mkdirSync(out, { recursive: true });
const files = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
  ['@tesseract.js-data/por/4.0.0_best_int/por.traineddata.gz', 'por.traineddata.gz'],
  // PaddleOCR PP-OCRv5 (Apache-2.0): lê muito melhor letras estilizadas das legendas.
  ['pdfmarkdown-ppocrv5-models/recognition/PP-OCRv5_mobile_rec_infer.onnx', 'ppocr-rec.onnx'],
  ['pdfmarkdown-ppocrv5-models/recognition/ppocrv5_dict.txt', 'ppocr-dict.txt'],
];
for (const [src, dst] of files) {
  const p = join(nm, src);
  if (!existsSync(p)) {
    console.error(`OCR em falta: ${p}`);
    process.exit(1);
  }
  copyFileSync(p, join(out, dst));
}
console.log(`ocr: ${files.length} ficheiros copiados para public/ocr`);

