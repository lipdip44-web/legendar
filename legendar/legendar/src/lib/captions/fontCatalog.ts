/**
 * Catálogo de fontes disponíveis para legendas.
 * Os ficheiros .woff2 (latin) são copiados para /public/fonts por scripts/copy-fonts.mjs,
 * por isso o site não depende do Google Fonts e funciona com isolamento de origem (COEP).
 */
export type FontCategory = 'sans' | 'condensed' | 'display' | 'rounded' | 'serif' | 'handwritten';

export interface FontDef {
  /** Nome CSS da família */
  family: string;
  /** Pasta do pacote @fontsource */
  pkg: string;
  category: FontCategory;
  weights: number[];
}

export const FONT_CATALOG: FontDef[] = [
  { family: 'Montserrat', pkg: 'montserrat', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Poppins', pkg: 'poppins', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Inter', pkg: 'inter', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Figtree', pkg: 'figtree', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Rubik', pkg: 'rubik', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Kanit', pkg: 'kanit', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'League Spartan', pkg: 'league-spartan', category: 'sans', weights: [500, 600, 700, 800, 900] },
  { family: 'Space Grotesk', pkg: 'space-grotesk', category: 'sans', weights: [500, 600, 700] },
  { family: 'Bricolage Grotesque', pkg: 'bricolage-grotesque', category: 'sans', weights: [500, 600, 700, 800] },
  { family: 'Archivo Black', pkg: 'archivo-black', category: 'display', weights: [400] },
  { family: 'Anton', pkg: 'anton', category: 'condensed', weights: [400] },
  { family: 'Bebas Neue', pkg: 'bebas-neue', category: 'condensed', weights: [400] },
  { family: 'Oswald', pkg: 'oswald', category: 'condensed', weights: [500, 600, 700] },
  { family: 'Barlow Condensed', pkg: 'barlow-condensed', category: 'condensed', weights: [600, 700, 800, 900] },
  { family: 'Luckiest Guy', pkg: 'luckiest-guy', category: 'display', weights: [400] },
  { family: 'Bangers', pkg: 'bangers', category: 'display', weights: [400] },
  { family: 'Lilita One', pkg: 'lilita-one', category: 'rounded', weights: [400] },
  { family: 'Titan One', pkg: 'titan-one', category: 'rounded', weights: [400] },
  { family: 'Paytone One', pkg: 'paytone-one', category: 'rounded', weights: [400] },
  { family: 'Fredoka', pkg: 'fredoka', category: 'rounded', weights: [500, 600, 700] },
  { family: 'Nunito', pkg: 'nunito', category: 'rounded', weights: [600, 700, 800, 900] },
  { family: 'Playfair Display', pkg: 'playfair-display', category: 'serif', weights: [500, 600, 700, 800, 900] },
  { family: 'DM Serif Display', pkg: 'dm-serif-display', category: 'serif', weights: [400] },
  { family: 'Permanent Marker', pkg: 'permanent-marker', category: 'handwritten', weights: [400] },
];

export function fontFileUrl(def: FontDef, weight: number): string {
  return `/fonts/${def.pkg}-latin-${weight}-normal.woff2`;
}

export function findFont(family: string): FontDef | undefined {
  const f = family.trim().toLowerCase();
  return FONT_CATALOG.find((d) => d.family.toLowerCase() === f);
}

/** Peso disponível mais próximo do pedido. */
export function nearestWeight(def: FontDef, weight: number): number {
  return def.weights.reduce((best, w) => (Math.abs(w - weight) < Math.abs(best - weight) ? w : best), def.weights[0]);
}
