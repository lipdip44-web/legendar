// Gera public/gfonts.json (catálogo compacto do Google Fonts) a partir de google-font-metadata.
// Uso: node scripts/build-gfonts.mjs <caminho para google-fonts-v1.json>
import { readFileSync, writeFileSync } from 'node:fs';
const src = process.argv[2];
const data = JSON.parse(readFileSync(src, 'utf8'));
const CAT = { 'sans-serif': 's', serif: 'r', display: 'd', handwriting: 'h', monospace: 'm' };
const BASE = 'https://fonts.gstatic.com/s/';
const out = [];
for (const f of Object.values(data)) {
  if (!f.subsets.includes('latin')) continue; // só fontes com alfabeto latino
  if (/^Material |Icons|Symbols/.test(f.family)) continue; // fontes de ícones
  const urls = {};
  for (const [w, styles] of Object.entries(f.variants)) {
    for (const [st, subs] of Object.entries(styles)) {
      const u = subs.latin?.url?.woff2;
      if (!u || !u.startsWith(BASE)) continue;
      urls[`${w}${st === 'italic' ? 'i' : ''}`] = u.slice(BASE.length);
    }
  }
  if (!Object.keys(urls).length) continue;
  out.push([f.family, CAT[f.category] ?? 'd', urls]);
}
out.sort((a, b) => a[0].localeCompare(b[0]));
writeFileSync(new URL('../public/gfonts.json', import.meta.url), JSON.stringify({ v: 1, base: BASE, fonts: out }));
console.log('gfonts:', out.length, 'famílias');
