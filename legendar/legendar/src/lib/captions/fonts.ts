import { allVariants, findFont, fontFileUrl, nearestWeight, type FontDef } from './fontCatalog';

const loaded = new Map<string, Promise<void>>();

/** Carrega (uma vez) a fonte indicada e espera até estar pronta para o canvas. */
export function ensureFont(family: string, weight: number, italic = false): Promise<void> {
  const def = findFont(family);
  if (!def) return Promise.resolve();
  const realItalic = italic && def.italics.length > 0;
  const w = nearestWeight(def, weight, realItalic);
  const k = `${def.family}::${w}::${realItalic ? 'i' : 'n'}`;
  let p = loaded.get(k);
  if (!p) {
    p = loadFace(def, w, realItalic).catch((err) => {
      loaded.delete(k);
      console.warn('Falha a carregar fonte', k, err);
    });
    loaded.set(k, p);
  }
  return p;
}

async function loadFace(def: FontDef, weight: number, italic: boolean) {
  const face = new FontFace(def.family, `url(${fontFileUrl(def, weight, italic)}) format('woff2')`, {
    weight: String(weight),
    style: italic ? 'italic' : 'normal',
    display: 'block',
  });
  await face.load();
  document.fonts.add(face);
}

/** Carrega as duas fontes de um estilo (normal e de destaque). */
export function ensureStyleFonts(style: {
  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  emphasisMode: string;
  emphasisFontFamily: string;
  emphasisFontWeight: number;
  emphasisItalic: boolean;
}): Promise<void> {
  const ps = [ensureFont(style.fontFamily, style.fontWeight, style.italic)];
  if (style.emphasisMode !== 'none') ps.push(ensureFont(style.emphasisFontFamily, style.emphasisFontWeight, style.emphasisItalic));
  return Promise.all(ps).then(() => undefined);
}

/** Carrega todas as variantes do catálogo (usado pela identificação de fontes). */
export async function ensureAllFonts(): Promise<void> {
  await Promise.all(allVariants().map((v) => ensureFont(v.def.family, v.weight, v.italic)));
}

/** String CSS de fonte para o canvas. */
export function fontString(family: string, weight: number, sizePx: number, italic = false): string {
  const def = findFont(family);
  const w = def ? nearestWeight(def, weight, italic) : weight;
  const generic = def?.category === 'serif' ? 'serif' : def?.category === 'mono' ? 'monospace' : 'sans-serif';
  return `${italic ? 'italic ' : ''}${w} ${sizePx.toFixed(2)}px "${def?.family ?? family}", ${generic}`;
}
