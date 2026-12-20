/**
 * Catálogo de fontes disponíveis para legendas.
 * Os ficheiros .woff2 (latin) são copiados para /public/fonts por scripts/copy-fonts.mjs,
 * por isso o site não depende do Google Fonts e funciona com isolamento de origem (COEP).
 */
export type FontCategory = 'sans' | 'condensed' | 'display' | 'rounded' | 'serif' | 'handwritten' | 'mono';

export interface FontDef {
  /** Nome CSS da família */
  family: string;
  /** Pasta do pacote @fontsource (fontes locais) */
  pkg: string;
  /**
   * local = servida pelo site; google = Google Fonts; fontsource = fontes livres fora do Google
   * (Fontsource/jsDelivr); fontshare = Fontshare (ITF); system = instalada no aparelho;
   * custom = criada a partir de um vídeo.
   */
  src?: 'local' | 'google' | 'fontsource' | 'fontshare' | 'system' | 'custom';
  /** Identificador no Fontshare (para pedir o CSS) */
  slug?: string;
  /** URLs por variante ("400", "700i", …) para fontes google/custom */
  urls?: Record<string, string>;
  /** Fonte de reserva para letras que a fonte criada não tem */
  fallback?: string;
  category: FontCategory;
  weights: number[];
  /** Pesos que têm versão itálica verdadeira */
  italics: number[];
}

export const FONT_CATALOG: FontDef[] = [
  { family: 'Inter Tight', pkg: 'inter-tight', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [500, 600, 700] },
  { family: 'Inter', pkg: 'inter', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [] },
  { family: 'Montserrat', pkg: 'montserrat', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [700, 800] },
  { family: 'Poppins', pkg: 'poppins', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [700] },
  { family: 'DM Sans', pkg: 'dm-sans', category: 'sans', weights: [500, 600, 700, 800], italics: [600] },
  { family: 'Plus Jakarta Sans', pkg: 'plus-jakarta-sans', category: 'sans', weights: [500, 600, 700, 800], italics: [] },
  { family: 'Manrope', pkg: 'manrope', category: 'sans', weights: [500, 600, 700, 800], italics: [] },
  { family: 'Figtree', pkg: 'figtree', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [] },
  { family: 'Rubik', pkg: 'rubik', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [] },
  { family: 'Kanit', pkg: 'kanit', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [] },
  { family: 'League Spartan', pkg: 'league-spartan', category: 'sans', weights: [500, 600, 700, 800, 900], italics: [] },
  { family: 'Space Grotesk', pkg: 'space-grotesk', category: 'sans', weights: [500, 600, 700], italics: [] },
  { family: 'Bricolage Grotesque', pkg: 'bricolage-grotesque', category: 'sans', weights: [500, 600, 700, 800], italics: [] },
  { family: 'Archivo Black', pkg: 'archivo-black', category: 'display', weights: [400], italics: [] },
  { family: 'Anton', pkg: 'anton', category: 'condensed', weights: [400], italics: [] },
  { family: 'Bebas Neue', pkg: 'bebas-neue', category: 'condensed', weights: [400], italics: [] },
  { family: 'Oswald', pkg: 'oswald', category: 'condensed', weights: [500, 600, 700], italics: [] },
  { family: 'Barlow Condensed', pkg: 'barlow-condensed', category: 'condensed', weights: [600, 700, 800, 900], italics: [] },
  { family: 'Luckiest Guy', pkg: 'luckiest-guy', category: 'display', weights: [400], italics: [] },
  { family: 'Bangers', pkg: 'bangers', category: 'display', weights: [400], italics: [] },
  { family: 'Lilita One', pkg: 'lilita-one', category: 'rounded', weights: [400], italics: [] },
  { family: 'Titan One', pkg: 'titan-one', category: 'rounded', weights: [400], italics: [] },
  { family: 'Paytone One', pkg: 'paytone-one', category: 'rounded', weights: [400], italics: [] },
  { family: 'Fredoka', pkg: 'fredoka', category: 'rounded', weights: [500, 600, 700], italics: [] },
  { family: 'Nunito', pkg: 'nunito', category: 'rounded', weights: [600, 700, 800, 900], italics: [] },
  { family: 'Instrument Serif', pkg: 'instrument-serif', category: 'serif', weights: [400], italics: [400] },
  { family: 'Playfair Display', pkg: 'playfair-display', category: 'serif', weights: [400, 500, 600, 700, 800, 900], italics: [400, 500, 600, 700] },
  { family: 'DM Serif Display', pkg: 'dm-serif-display', category: 'serif', weights: [400], italics: [400] },
  { family: 'Cormorant Garamond', pkg: 'cormorant-garamond', category: 'serif', weights: [500, 600, 700], italics: [500, 600, 700] },
  { family: 'Libre Baskerville', pkg: 'libre-baskerville', category: 'serif', weights: [400, 700], italics: [400] },
  { family: 'Roboto', pkg: 'roboto', category: 'sans', weights: [500, 700, 900], italics: [] },
  { family: 'Open Sans', pkg: 'open-sans', category: 'sans', weights: [600, 700, 800], italics: [] },
  { family: 'Lato', pkg: 'lato', category: 'sans', weights: [700, 900], italics: [] },
  { family: 'Raleway', pkg: 'raleway', category: 'sans', weights: [600, 700, 800], italics: [] },
  { family: 'Outfit', pkg: 'outfit', category: 'sans', weights: [500, 600, 700, 800], italics: [] },
  { family: 'Sora', pkg: 'sora', category: 'sans', weights: [600, 700, 800], italics: [] },
  { family: 'Work Sans', pkg: 'work-sans', category: 'sans', weights: [600, 700, 800], italics: [] },
  { family: 'Archivo', pkg: 'archivo', category: 'sans', weights: [600, 700, 800], italics: [] },
  { family: 'Courier Prime', pkg: 'courier-prime', category: 'mono', weights: [400, 700], italics: [] },
  { family: 'Special Elite', pkg: 'special-elite', category: 'mono', weights: [400], italics: [] },
  { family: 'Space Mono', pkg: 'space-mono', category: 'mono', weights: [400, 700], italics: [] },
  { family: 'IBM Plex Mono', pkg: 'ibm-plex-mono', category: 'mono', weights: [500, 700], italics: [] },
  { family: 'Caveat', pkg: 'caveat', category: 'handwritten', weights: [600, 700], italics: [] },
  { family: 'Dancing Script', pkg: 'dancing-script', category: 'handwritten', weights: [600, 700], italics: [] },
  { family: 'Pacifico', pkg: 'pacifico', category: 'handwritten', weights: [400], italics: [] },
  { family: 'Permanent Marker', pkg: 'permanent-marker', category: 'handwritten', weights: [400], italics: [] },
];

export function fontFileUrl(def: FontDef, weight: number, italic = false): string {
  if (def.urls) return def.urls[`${weight}${italic ? 'i' : ''}`] ?? def.urls[`${weight}`] ?? Object.values(def.urls)[0];
  return `/fonts/${def.pkg}-latin-${weight}-${italic ? 'italic' : 'normal'}.woff2`;
}

// ---------- Registo: fontes locais + Google Fonts + fontes criadas ----------
const registry = new Map<string, FontDef>();
for (const d of FONT_CATALOG) registry.set(d.family.toLowerCase(), { ...d, src: 'local' });
const extraListeners = new Set<() => void>();

/** Junta fontes ao registo (as locais têm sempre prioridade). */
export function registerFonts(defs: FontDef[]) {
  for (const d of defs) {
    const k = d.family.toLowerCase();
    const cur = registry.get(k);
    if (cur && cur.src === 'local' && d.src !== 'custom') continue;
    registry.set(k, d);
  }
  extraListeners.forEach((f) => f());
}
export function onFontsRegistered(f: () => void) {
  extraListeners.add(f);
  return () => extraListeners.delete(f);
}

export function findFont(family: string): FontDef | undefined {
  return registry.get(family.trim().toLowerCase());
}

/** Todas as famílias conhecidas (locais, Google e criadas). */
export function allFonts(): FontDef[] {
  return [...registry.values()];
}

const GCAT: Record<string, FontCategory> = { s: 'sans', r: 'serif', d: 'display', h: 'handwritten', m: 'mono' };
let googleP: Promise<FontDef[]> | null = null;
/** Carrega (uma vez) o catálogo completo do Google Fonts (~1900 famílias). */
export function loadGoogleCatalog(): Promise<FontDef[]> {
  if (!googleP) {
    googleP = fetch('/gfonts.json')
      .then((r) => r.json())
      .then((j: { base: string; fonts: [string, string, Record<string, string>][] }) => {
        const defs: FontDef[] = j.fonts.map(([family, c, urls]) => {
          const keys = Object.keys(urls);
          const weights = [...new Set(keys.filter((k) => !k.endsWith('i')).map(Number))].sort((a, b) => a - b);
          const italics = [...new Set(keys.filter((k) => k.endsWith('i')).map((k) => Number(k.slice(0, -1))))].sort((a, b) => a - b);
          const full: Record<string, string> = {};
          for (const k of keys) full[k] = j.base + urls[k];
          return { family, pkg: '', src: 'google' as const, category: GCAT[c] ?? 'display', weights: weights.length ? weights : italics, italics, urls: full };
        });
        registerFonts(defs);
        return defs;
      })
      .catch((e) => {
        googleP = null;
        throw e;
      });
  }
  return googleP;
}

const XCAT: Record<string, FontCategory> = GCAT;
const nums = (s: string) => (s ? s.split(',').map(Number) : []);

let xfontsP: Promise<FontDef[]> | null = null;
/** Fontes livres que não estão no Google (Fontsource "other": Geist, Metropolis, Glacial Indifference…). */
export function loadFontsourceCatalog(): Promise<FontDef[]> {
  if (!xfontsP) {
    xfontsP = fetch('/xfonts.json')
      .then((r) => r.json())
      .then((j: { base: string; fonts: [string, string, string, string, string][] }) => {
        const defs: FontDef[] = j.fonts.map(([family, c, id, w, i]) => {
          const weights = nums(w);
          const italics = nums(i);
          const urls: Record<string, string> = {};
          for (const x of weights) urls[`${x}`] = `${j.base}${id}@latest/latin-${x}-normal.woff2`;
          for (const x of italics) urls[`${x}i`] = `${j.base}${id}@latest/latin-${x}-italic.woff2`;
          return { family, pkg: '', src: 'fontsource' as const, category: XCAT[c] ?? 'display', weights: weights.length ? weights : italics, italics, urls };
        });
        registerFonts(defs);
        return defs;
      })
      .catch((e) => {
        xfontsP = null;
        throw e;
      });
  }
  return xfontsP;
}

let fontshareP: Promise<FontDef[]> | null = null;
/** Fontshare (Satoshi, General Sans, Clash Display, Cabinet Grotesk…), grátis para uso comercial. */
export function loadFontshareCatalog(): Promise<FontDef[]> {
  if (!fontshareP) {
    fontshareP = fetch('/api/fontshare')
      .then((r) => r.json())
      .then((j: { fonts: [string, string, string, number[], number[]][] }) => {
        const defs: FontDef[] = (j.fonts ?? []).map(([family, c, slug, weights, italics]) => ({
          family,
          pkg: '',
          src: 'fontshare' as const,
          slug,
          category: XCAT[c] ?? 'display',
          weights: weights.length ? weights : italics,
          italics,
        }));
        if (!defs.length) fontshareP = null;
        registerFonts(defs);
        return defs;
      })
      .catch(() => {
        fontshareP = null;
        return [];
      });
  }
  return fontshareP;
}

/**
 * Fontes muito usadas em vídeos que vêm instaladas no Windows/Mac/iPhone (não podem ser
 * descarregadas legalmente). Só aparecem se o aparelho as tiver.
 */
const SYSTEM_FONTS: [string, FontCategory, number[], number[]][] = [
  ['Impact', 'condensed', [400], []],
  ['Arial', 'sans', [400, 700], [400, 700]],
  ['Arial Black', 'display', [900], []],
  ['Helvetica', 'sans', [400, 700], [400, 700]],
  ['Helvetica Neue', 'sans', [400, 500, 700], [400, 700]],
  ['Futura', 'sans', [500, 700], [500]],
  ['Avenir', 'sans', [400, 500, 800, 900], [400]],
  ['Avenir Next', 'sans', [400, 500, 600, 700, 800], [400, 700]],
  ['Avenir Next Condensed', 'condensed', [500, 600, 700, 800], []],
  ['Gill Sans', 'sans', [400, 600, 700], [400]],
  ['Optima', 'sans', [400, 700, 800], [400]],
  ['Verdana', 'sans', [400, 700], [400, 700]],
  ['Tahoma', 'sans', [400, 700], []],
  ['Trebuchet MS', 'sans', [400, 700], [400, 700]],
  ['Segoe UI', 'sans', [400, 600, 700, 900], [400, 700]],
  ['Calibri', 'sans', [400, 700], [400, 700]],
  ['Century Gothic', 'sans', [400, 700], [400, 700]],
  ['Franklin Gothic Medium', 'sans', [500], [500]],
  ['Bahnschrift', 'condensed', [400, 600, 700], []],
  ['Comic Sans MS', 'handwritten', [400, 700], []],
  ['Marker Felt', 'handwritten', [400, 700], []],
  ['Chalkboard SE', 'handwritten', [400, 700], []],
  ['Noteworthy', 'handwritten', [400, 700], []],
  ['Georgia', 'serif', [400, 700], [400, 700]],
  ['Times New Roman', 'serif', [400, 700], [400, 700]],
  ['Baskerville', 'serif', [400, 600, 700], [400, 600]],
  ['Didot', 'serif', [400, 700], [400]],
  ['Bodoni 72', 'serif', [400, 700], [400]],
  ['Hoefler Text', 'serif', [400, 900], [400]],
  ['Palatino', 'serif', [400, 700], [400, 700]],
  ['Rockwell', 'serif', [400, 700], [400]],
  ['American Typewriter', 'mono', [400, 700], []],
  ['Courier New', 'mono', [400, 700], [400, 700]],
  ['Consolas', 'mono', [400, 700], [400]],
  ['Menlo', 'mono', [400, 700], [400]],
];

let systemDone: FontDef[] | null = null;
/** Regista as fontes do sistema que este aparelho tem (mede o texto com e sem a fonte). */
export function loadSystemFonts(): FontDef[] {
  if (systemDone) return systemDone;
  systemDone = [];
  try {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(10, 10) : document.createElement('canvas');
    const ctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (!ctx) return systemDone;
    const sample = 'mmmmmmmmmlli WQgjy 0123 ÁÇãé';
    const width = (font: string) => {
      ctx.font = font;
      return ctx.measureText(sample).width;
    };
    const generics = ['monospace', 'serif', 'sans-serif'];
    const base = generics.map((g) => width(`40px ${g}`));
    for (const [family, category, weights, italics] of SYSTEM_FONTS) {
      if (registry.has(family.toLowerCase())) continue;
      const w = weights.includes(400) ? 400 : weights[0];
      const has = generics.some((g, i) => Math.abs(width(`${w} 40px "${family}", ${g}`) - base[i]) > 0.5);
      if (has) systemDone.push({ family, pkg: '', src: 'system', category, weights, italics });
    }
    if (systemDone.length) registerFonts(systemDone);
  } catch {
    /* sem canvas: ignora */
  }
  return systemDone;
}

/** Carrega todos os catálogos (Google, Fontsource, Fontshare e fontes do sistema). */
export function loadAllCatalogs(): Promise<FontDef[]> {
  loadSystemFonts();
  return Promise.all([
    loadGoogleCatalog().catch(() => [] as FontDef[]),
    loadFontsourceCatalog().catch(() => [] as FontDef[]),
    loadFontshareCatalog(),
  ]).then(() => allFonts());
}

/**
 * Fontes pagas muito usadas → alternativas livres para testar (a comparação letra a letra
 * decide; só servem como candidatas extra).
 */
const ALIASES: Record<string, string[]> = {
  'proxima nova': ['Montserrat', 'Figtree', 'Metropolis'],
  gilroy: ['Plus Jakarta Sans', 'Outfit', 'Urbanist', 'Metropolis'],
  futura: ['Futura', 'Jost', 'League Spartan', 'Glacial Indifference'],
  'futura pt': ['Futura', 'Jost', 'League Spartan'],
  helvetica: ['Helvetica', 'Arimo', 'Inter', 'Helvetica Neue'],
  'helvetica neue': ['Helvetica Neue', 'Arimo', 'Inter'],
  arial: ['Arial', 'Arimo'],
  'arial black': ['Arial Black', 'Archivo Black'],
  impact: ['Impact', 'Anton', 'Oswald', 'League Gothic'],
  avenir: ['Avenir', 'Avenir Next', 'Nunito Sans', 'Figtree'],
  'avenir next': ['Avenir Next', 'Nunito Sans', 'Figtree'],
  gotham: ['Montserrat', 'Metropolis'],
  'sf pro': ['Inter', 'Geist'],
  'sf pro display': ['Inter', 'Geist'],
  'san francisco': ['Inter', 'Geist'],
  circular: ['DM Sans', 'Figtree', 'Satoshi'],
  'product sans': ['Google Sans', 'Poppins', 'Outfit'],
  'the bold font': ['Archivo Black', 'Anton', 'Montserrat'],
  'komika axis': ['Bangers', 'Luckiest Guy', 'Komika Axis'],
  'times new roman': ['Times New Roman', 'Tinos'],
  'neue haas grotesk': ['Inter', 'Arimo', 'Helvetica Neue'],
  'neue montreal': ['Inter', 'Satoshi', 'General Sans'],
  'bebas': ['Bebas Neue'],
  'tiktok sans': ['TikTok Sans'],
  'clash display': ['Clash Display'],
  satoshi: ['Satoshi'],
  'eurostile': ['Michroma', 'Orbitron'],
  'brush script': ['Dancing Script', 'Pacifico'],
  'courier': ['Courier New', 'Courier Prime'],
};

/** Nomes a testar para um palpite (o próprio + alternativas livres conhecidas). */
export function expandGuess(name: string): string[] {
  const k = name.trim().toLowerCase().replace(/\s+(bold|black|regular|medium|semibold|extrabold|heavy|italic)$/g, '');
  return [name, ...(ALIASES[k] ?? [])];
}

/** Peso disponível mais próximo do pedido. */
export function nearestWeight(def: FontDef, weight: number, italic = false): number {
  const list = italic && def.italics.length ? def.italics : def.weights.length ? def.weights : def.italics;
  return list.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), list[0]);
}

export function hasItalic(def: FontDef): boolean {
  return def.italics.length > 0;
}

/** Todas as variantes (peso × estilo) do catálogo. */
export function allVariants(): { def: FontDef; weight: number; italic: boolean }[] {
  return FONT_CATALOG.flatMap((def) => [
    ...def.weights.map((weight) => ({ def, weight, italic: false })),
    ...def.italics.map((weight) => ({ def, weight, italic: true })),
  ]);
}
