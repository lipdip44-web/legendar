import { FONT_CATALOG, findFont, fontFileUrl, nearestWeight, type FontDef } from './fontCatalog';

const loaded = new Map<string, Promise<void>>();

function key(family: string, weight: number) {
  return `${family}::${weight}`;
}

/** Carrega (uma vez) a fonte indicada e espera até estar pronta para o canvas. */
export function ensureFont(family: string, weight: number): Promise<void> {
  const def = findFont(family);
  if (!def) return Promise.resolve();
  const w = nearestWeight(def, weight);
  const k = key(def.family, w);
  let p = loaded.get(k);
  if (!p) {
    p = loadFace(def, w).catch((err) => {
      loaded.delete(k);
      console.warn('Falha a carregar fonte', k, err);
    });
    loaded.set(k, p);
  }
  return p;
}

async function loadFace(def: FontDef, weight: number) {
  const face = new FontFace(def.family, `url(${fontFileUrl(def, weight)}) format('woff2')`, {
    weight: String(weight),
    style: 'normal',
    display: 'block',
  });
  await face.load();
  document.fonts.add(face);
}

/** Carrega todas as variantes do catálogo (usado pela identificação de fontes). */
export async function ensureAllFonts(): Promise<void> {
  await Promise.all(FONT_CATALOG.flatMap((d) => d.weights.map((w) => ensureFont(d.family, w))));
}

/** String CSS de fonte para o canvas. */
export function fontString(family: string, weight: number, sizePx: number, italic = false): string {
  const def = findFont(family);
  const w = def ? nearestWeight(def, weight) : weight;
  return `${italic ? 'italic ' : ''}${w} ${sizePx.toFixed(2)}px "${def?.family ?? family}", sans-serif`;
}
