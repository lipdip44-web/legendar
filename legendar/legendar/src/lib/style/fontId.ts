import { allFonts, findFont, FONT_CATALOG, loadGoogleCatalog, type FontCategory, type FontDef } from '../captions/fontCatalog';
import { classifyFont, type ClassifiedFont } from './fontClassifier';
import { matchFont, type FontCandidate, type MatchTarget } from './fontMatch';
import { maskBounds } from './raster';

/** Fontes "máquina de escrever" que o Google classifica como "display" mas parecem mono. */
const TYPEWRITER = ['Special Elite', 'Courier Prime', 'Cutive Mono', 'Cutive', 'Anonymous Pro', 'Kosugi', 'Libertinus Mono', 'Syne Mono', 'Xanh Mono', 'Nova Mono', 'Lekton', 'PT Mono', 'B612 Mono'];

/** Uma pontuação a partir da qual a fonte é dada como encontrada (calibrado nos testes). */
export const GOOD_SCORE = 0.72;

/**
 * A fonte é a original? Ou tem pontuação alta, ou ganha com grande vantagem sobre a 2.ª família
 * (quando a fonte não existe, várias parecidas ficam muito próximas umas das outras).
 */
export function isExactMatch(c: FontCandidate[]): boolean {
  const top = c[0];
  if (!top) return false;
  if (top.score >= GOOD_SCORE) return true;
  const second = c.find((x) => x.family !== top.family);
  return top.score >= 0.6 && (!second || top.score - second.score >= 0.15);
}

export interface IdentifyOpts {
  italic: boolean | null;
  guesses: string[];
  category?: FontCategory;
  weightHint?: number;
  /** As palavras têm todas a mesma largura por letra (fonte monoespaçada) */
  monospace?: boolean;
  /** Procurar em todas as fontes do Google da mesma categoria se não houver boa correspondência */
  deep?: boolean;
  onProgress?: (msg: string, frac?: number) => void;
}

export interface IdentifyResult {
  candidates: FontCandidate[];
  classifier: ClassifiedFont[];
  /** quantas variantes foram comparadas */
  tested: number;
}

/** Imagem "texto preto sobre branco" com as palavras do vídeo (para o reconhecedor neuronal). */
function classifierImages(targets: MatchTarget[]): OffscreenCanvas[] {
  const crops = targets
    .map((t) => {
      const b = maskBounds(t.mask, t.w, t.mask.length / t.w, t.box) ?? t.box;
      return { t, b };
    })
    .filter(({ b }) => b.y1 - b.y0 >= 6);
  if (!crops.length) return [];
  const H = 64;
  const scaled = crops.map(({ t, b }) => {
    const k = H / (b.y1 - b.y0);
    const w = Math.max(1, Math.round((b.x1 - b.x0) * k));
    const c = new OffscreenCanvas(w, H);
    const ctx = c.getContext('2d')!;
    const id = ctx.createImageData(w, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < w; x++) {
        const sx = Math.min(t.w - 1, Math.floor(b.x0 + x / k));
        const sy = Math.floor(b.y0 + y / k);
        const v = t.mask[sy * t.w + sx] ? 0 : 255;
        const o = (y * w + x) * 4;
        id.data[o] = id.data[o + 1] = id.data[o + 2] = v;
        id.data[o + 3] = 255;
      }
    ctx.putImageData(id, 0, 0);
    return c;
  });
  // Mosaico quase quadrado (como um parágrafo de texto), mais cada palavra comprida sozinha.
  const total = scaled.reduce((n, c) => n + c.width + 24, 0);
  const rowW = Math.max(Math.max(...scaled.map((c) => c.width)), Math.sqrt(total * (H + 20)) * 1.2);
  const rows: OffscreenCanvas[][] = [[]];
  let cur = 0;
  for (const c of scaled) {
    if (cur + c.width > rowW && rows[rows.length - 1].length) {
      rows.push([]);
      cur = 0;
    }
    rows[rows.length - 1].push(c);
    cur += c.width + 24;
  }
  const mos = new OffscreenCanvas(Math.ceil(rowW) + 48, rows.length * (H + 20) + 40);
  const mctx = mos.getContext('2d')!;
  mctx.fillStyle = '#fff';
  mctx.fillRect(0, 0, mos.width, mos.height);
  rows.forEach((r, ri) => {
    let x = 24;
    for (const c of r) {
      mctx.drawImage(c, x, 20 + ri * (H + 20));
      x += c.width + 24;
    }
  });
  const singles = scaled
    .slice()
    .sort((a, b) => b.width - a.width)
    .slice(0, 2)
    .map((c) => {
      const o = new OffscreenCanvas(c.width + 40, H + 40);
      const x = o.getContext('2d')!;
      x.fillStyle = '#fff';
      x.fillRect(0, 0, o.width, o.height);
      x.drawImage(c, 20, 20);
      return o;
    });
  return [mos, ...singles];
}

export async function identifyFont(targets: MatchTarget[], opts: IdentifyOpts): Promise<IdentifyResult> {
  const say = opts.onProgress ?? (() => undefined);
  let google: FontDef[] = [];
  try {
    google = await loadGoogleCatalog();
  } catch {
    say('Sem ligação ao Google Fonts: comparo só com as fontes do site.');
  }

  // 1. Reconhecedor neuronal (3500 variantes do Google Fonts), se conseguir descarregar o modelo.
  let classifier: ClassifiedFont[] = [];
  if (google.length) {
    try {
      say('A reconhecer a fonte com a rede neuronal…');
      // Limite de tempo: se o reconhecedor demorar demasiado (rede lenta, PC fraco), segue sem ele.
      let downloading = false;
      const run = classifyFont(
        classifierImages(targets),
        30,
        (p) => {
          downloading = p < 1;
          say(`A descarregar o reconhecedor de fontes (só da primeira vez)… ${Math.round(p * 100)}%`, p);
        },
        (m) => say(m),
      );
      let done = false;
      const limit = async (): Promise<ClassifiedFont[]> => {
        // Enquanto descarrega não conta; depois tem 30 s para arrancar e responder.
        for (;;) {
          await new Promise((r) => setTimeout(r, 30000));
          if (done) return [];
          if (!downloading) throw new Error('O reconhecedor de fontes demorou demasiado');
        }
      };
      try {
        classifier = await Promise.race([run, limit()]);
      } finally {
        done = true;
        run.catch(() => undefined);
      }
    } catch (e) {
      console.warn('Reconhecedor de fontes indisponível', e);
      say('O reconhecedor de fontes não respondeu a tempo; continuo com a comparação letra a letra.');
    }
  }

  // 2. Primeira ronda: catálogo do site + sugestões da IA + sugestões da rede neuronal.
  const fams = new Map<string, FontDef>();
  const add = (name: string) => {
    const d = findFont(name);
    if (d && d.src !== 'custom') fams.set(d.family, d);
  };
  for (const d of FONT_CATALOG) add(d.family);
  for (const g of opts.guesses) add(g);
  for (const c of classifier) add(c.family);
  const cat = opts.monospace ? 'mono' : opts.category;
  if (opts.monospace) {
    for (const d of google) if (d.category === 'mono') fams.set(d.family, d);
    for (const t of TYPEWRITER) add(t);
  }
  const extra = classifier.map((c) => ({ family: c.family, weight: c.weight, italic: c.italic }));
  say(`A comparar letra a letra com ${fams.size} fontes…`);
  let tested = 0;
  const r1 = await matchFont(targets, {
    italic: opts.italic,
    guesses: [...opts.guesses, ...classifier.slice(0, 8).map((c) => c.family)],
    category: cat,
    weightHint: opts.weightHint,
    pool: [...fams.values()],
    extra,
    shortlist: 56,
    onProgress: (d, t) => {
      tested = t;
      say(`A carregar fontes para comparar… ${d}/${t}`, d / t);
    },
  });
  let all = r1;

  // 3. Pesquisa profunda: todas as fontes do Google da categoria provável.
  if (opts.deep && google.length && (all[0]?.score ?? 0) < GOOD_SCORE) {
    const cats = new Set<FontCategory>();
    if (cat) cats.add(cat);
    for (const c of classifier.slice(0, 6)) {
      const d = findFont(c.family);
      if (d) cats.add(d.category);
    }
    if (!cats.size) cats.add('sans');
    if (cats.has('mono')) cats.add('display');
    // As famílias mais parecidas com as melhores até agora primeiro; no máximo 300 (rapidez).
    const pool2 = google.filter((d) => cats.has(d.category) && !fams.has(d.family))
      .sort((a, b) => b.weights.length + b.italics.length - (a.weights.length + a.italics.length))
      .slice(0, 300);
    say(`Não encontrei uma igual: a procurar em mais ${pool2.length} fontes do Google…`);
    const r2 = await matchFont(targets, {
      italic: opts.italic,
      guesses: opts.guesses,
      category: cat,
      weightHint: opts.weightHint,
      pool: pool2,
      shortlist: 72,
      maxWeights: 2,
      onProgress: (d, t) => say(`Pesquisa profunda: ${d}/${t} fontes carregadas`, d / t),
    });
    tested += pool2.length;
    all = [...r1, ...r2].sort((a, b) => b.score - a.score);
  }
  return { candidates: all, classifier, tested };
}

/** Fontes monoespaçadas: largura por letra igual em todas as palavras (texto conhecido). */
export function looksMonospace(words: { text: string; width: number; height: number }[]): boolean {
  const per = words
    .filter((w) => w.text.replace(/[^\p{L}]/gu, '').length >= 3 && !/[^\p{L}]/u.test(w.text))
    .map((w) => w.width / w.height / [...w.text].length);
  if (per.length < 4) return false;
  const m = per.reduce((a, b) => a + b, 0) / per.length;
  const sd = Math.sqrt(per.reduce((a, b) => a + (b - m) ** 2, 0) / per.length);
  return sd / m < 0.075;
}

export { allFonts };
