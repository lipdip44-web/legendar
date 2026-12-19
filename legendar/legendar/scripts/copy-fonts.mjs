// Copia os ficheiros woff2 (subconjunto latin) usados no catálogo para public/fonts.
import { readFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogSrc = readFileSync(join(root, 'src/lib/captions/fontCatalog.ts'), 'utf8');
const entries = [...catalogSrc.matchAll(/pkg: '([^']+)'[^\n]*weights: \[([^\]]+)\]/g)];
const out = join(root, 'public/fonts');
mkdirSync(out, { recursive: true });

let count = 0;
for (const [, pkg, weights] of entries) {
  for (const w of weights.split(',').map((s) => s.trim())) {
    const name = `${pkg}-latin-${w}-normal.woff2`;
    const src = join(root, 'node_modules/@fontsource', pkg, 'files', name);
    if (!existsSync(src)) {
      console.error(`Fonte em falta: ${src}`);
      process.exit(1);
    }
    copyFileSync(src, join(out, name));
    count++;
  }
}
console.log(`fonts: ${count} ficheiros copiados para public/fonts`);
