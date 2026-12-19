import { registerFonts, type FontCategory, type FontDef } from './fontCatalog';
import { fontsDb, type StoredFont } from '../store/db';

/** Fontes criadas a partir de vídeos (guardadas no navegador) → registadas como famílias normais. */
let loadedP: Promise<FontDef[]> | null = null;
const urls = new Map<string, string>();

function toDef(f: StoredFont): FontDef {
  let url = urls.get(f.family);
  if (!url) {
    url = URL.createObjectURL(new Blob([f.data], { type: 'font/otf' }));
    urls.set(f.family, url);
  }
  return {
    family: f.family,
    pkg: '',
    src: 'custom',
    category: (f.category as FontCategory) || 'display',
    weights: [f.weight],
    italics: f.italic ? [f.weight] : [],
    urls: { [`${f.weight}`]: url, [`${f.weight}i`]: url },
    fallback: f.fallback,
  };
}

export function loadCustomFonts(): Promise<FontDef[]> {
  if (!loadedP) {
    loadedP = fontsDb
      .list()
      .then((all) => {
        const defs = all.map(toDef);
        registerFonts(defs);
        return defs;
      })
      .catch(() => []);
  }
  return loadedP;
}

/** Guarda e regista uma fonte nova. */
export async function saveCustomFont(f: StoredFont): Promise<FontDef> {
  await fontsDb.put(f);
  const old = urls.get(f.family);
  if (old) URL.revokeObjectURL(old);
  urls.delete(f.family);
  const def = toDef(f);
  registerFonts([def]);
  return def;
}
