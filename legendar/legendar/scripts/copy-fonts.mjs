// Copia os ficheiros woff2 (subconjunto latin) usados no catálogo para public/fonts.
import { readFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const catalogSrc = readFileSync(join(root, 'src/lib/captions/fontCatalog.ts'), 'utf8');
const entries = [...catalogSrc.matchAll(/pkg: '([^']+)'[^\n]*weights: \[([^\]]*)\][^\n]*italics: \[([^\]]*)\]/g)];
const out = join(root, 'public/fonts');
mkdirSync(out, { recursive: true });

const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
let count = 0;
for (const [, pkg, weights, italics] of entries) {
  const files = [...list(weights).map((w) => `${w}-normal`), ...list(italics).map((w) => `${w}-italic`)];
  for (const v of files) {
    const name = `${pkg}-latin-${v}.woff2`;
    const src = join(root, 'node_modules/@fontsource', pkg, 'files', name);
    if (!existsSync(src)) {
      console.error(`Fonte em falta: ${src}`);
      process.exit(1);
    }
    copyFileSync(src, join(out, name));
    count++;
  }
}
if (entries.length < 10) {
  console.error('Catálogo de fontes não reconhecido.');
  process.exit(1);
}
console.log(`fonts: ${count} ficheiros copiados para public/fonts`);
