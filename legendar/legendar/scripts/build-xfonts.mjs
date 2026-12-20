// Gera public/xfonts.json: fontes livres que NÃO estão no Google Fonts (Fontsource "other").
// Uso: node scripts/build-xfonts.mjs            → usa a API do Fontsource (atualizado)
//      node scripts/build-xfonts.mjs --offline  → usa scripts/data/fontsource-other.txt
import { readFileSync, writeFileSync } from 'node:fs';

const CAT = { 'sans-serif': 's', serif: 'r', 'slab-serif': 'r', display: 'd', handwriting: 'h', monospace: 'm' };
// Fontes de símbolos/píxeis CJK que não servem para legendas.
const SKIP = /^(DSEG|Fusion Pixel|Galmuri|YakuHan|Bravura|Unifont|DejaVu Math|IBM Plex Math)/;

async function fromApi() {
  const r = await fetch('https://api.fontsource.org/v1/fonts?type=other');
  if (!r.ok) throw new Error('API ' + r.status);
  return (await r.json()).map((f) => ({ id: f.id, family: f.family, category: f.category, weights: f.weights, styles: f.styles, subsets: f.subsets }));
}
function fromFile() {
  return readFileSync(new URL('./data/fontsource-other.txt', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .map((l) => {
      const [id, family, category, w, st, sub] = l.split('|');
      return { id, family, category, weights: w.split(',').map(Number), styles: st.split(','), subsets: sub.split(',') };
    });
}

const list = process.argv.includes('--offline') ? fromFile() : await fromApi().catch((e) => (console.warn('API indisponível, uso a lista guardada:', e.message), fromFile()));
const google = new Set(JSON.parse(readFileSync(new URL('../public/gfonts.json', import.meta.url), 'utf8')).fonts.map((f) => f[0].toLowerCase()));
const out = [];
for (const f of list) {
  if (!f.subsets.includes('latin') || !CAT[f.category] || SKIP.test(f.family) || google.has(f.family.toLowerCase())) continue;
  const w = f.styles.includes('normal') ? f.weights.join(',') : '';
  const i = f.styles.includes('italic') ? f.weights.join(',') : '';
  out.push([f.family.replace(/\*$/, ''), CAT[f.category], f.id, w, i]);
}
out.sort((a, b) => a[0].localeCompare(b[0]));
writeFileSync(new URL('../public/xfonts.json', import.meta.url), JSON.stringify({ v: 1, base: 'https://cdn.jsdelivr.net/fontsource/fonts/', fonts: out }));
console.log('xfonts:', out.length, 'famílias');
