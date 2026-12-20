import { allVariants, findFont, fontFileUrl, loadAllCatalogs, nearestWeight, type FontDef } from './fontCatalog';
import { loadCustomFonts } from './customFonts';

const loaded = new Map<string, Promise<void>>();

/** Carrega (uma vez) a fonte indicada e espera até estar pronta para o canvas. */
export function ensureFont(family: string, weight: number, italic = false): Promise<void> {
  const def = findFont(family);
  if (!def) {
    // Fonte de um catálogo externo ou criada a partir de um vídeo: carrega os catálogos e tenta de novo.
    return Promise.all([loadAllCatalogs().catch(() => []), loadCustomFonts().catch(() => [])]).then(() =>
      findFont(family) ? ensureFont(family, weight, italic) : undefined,
    );
  }
  const realItalic = italic && def.italics.length > 0;
  const w = nearestWeight(def, weight, realItalic);
  const k = `${def.family}::${w}::${realItalic ? 'i' : 'n'}`;
  let p = loaded.get(k);
  if (!p) {
    p = Promise.all([loadFace(def, w, realItalic), def.fallback ? ensureFont(def.fallback, weight, false) : undefined]).then(() => undefined).catch((err) => {
      loaded.delete(k);
      console.warn('Falha a carregar fonte', k, err);
    });
    loaded.set(k, p);
  }
  return p;
}

const fontshareCss = new Set<string>();

/** Espera que o navegador tenha a variante pronta (fontes do sistema / Fontshare). */
async function waitFace(def: FontDef, weight: number, italic: boolean) {
  const spec = `${italic ? 'italic ' : ''}${weight} 40px "${def.family}"`;
  const faces = await document.fonts.load(spec, 'AaBbÇç');
  if (def.src === 'system') return;
  if (!faces.length) throw new Error(`Fonte indisponível: ${def.family}`);
}

async function loadFace(def: FontDef, weight: number, italic: boolean) {
  if (def.src === 'system') return waitFace(def, weight, italic);
  if (def.src === 'fontshare') {
    // CSS oficial do Fontshare (as fontes vêm do CDN deles, como em qualquer site).
    const code = `${def.slug}@${weight + (italic ? 1 : 0)}`;
    if (!fontshareCss.has(code)) {
      fontshareCss.add(code);
      await new Promise<void>((resolve, reject) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `https://api.fontshare.com/v2/css?f[]=${encodeURIComponent(code)}&display=block`;
        link.onload = () => resolve();
        link.onerror = () => {
          fontshareCss.delete(code);
          link.remove();
          reject(new Error(`Fontshare indisponível: ${def.family}`));
        };
        document.head.appendChild(link);
      });
    }
    return waitFace(def, weight, italic);
  }
  const url = fontFileUrl(def, weight, italic);
  const face = new FontFace(def.family, `url(${url})${def.src === 'custom' ? '' : " format('woff2')"}`, {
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

/** Carrega todas as variantes do catálogo local (usado pela identificação de fontes). */
export async function ensureAllFonts(): Promise<void> {
  await Promise.all(allVariants().map((v) => ensureFont(v.def.family, v.weight, v.italic)));
}

/** Já está carregada? (sem esperar) */
export function isFontReady(family: string, weight: number, italic = false): boolean {
  const def = findFont(family);
  if (!def) return false;
  const realItalic = italic && def.italics.length > 0;
  return loaded.has(`${def.family}::${nearestWeight(def, weight, realItalic)}::${realItalic ? 'i' : 'n'}`);
}

/** String CSS de fonte para o canvas. */
export function fontString(family: string, weight: number, sizePx: number, italic = false): string {
  const def = findFont(family);
  const w = def ? nearestWeight(def, weight, italic) : weight;
  const generic = def?.category === 'serif' ? 'serif' : def?.category === 'mono' ? 'monospace' : 'sans-serif';
  // Itálico só se a fonte tiver itálico verdadeiro (senão o navegador inclina a normal).
  const fb = def?.fallback ? `"${def.fallback}", ` : '';
  return `${italic ? 'italic ' : ''}${w} ${sizePx.toFixed(2)}px "${def?.family ?? family}", ${fb}${generic}`;
}
