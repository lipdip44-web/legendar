import type { CaptionStyle, Word } from '../types';
import { endsClause, endsSentence } from './text';

/**
 * Palavras funcionais (PT/EN/ES/FR/IT/DA) que nunca devem ser palavra-chave.
 * Uma palavra-chave boa é um substantivo, verbo forte ou adjetivo com significado visual.
 */
const STOP = new Set(
  `a o as os um uma uns umas de do da dos das em no na nos nas por pelo pela pelos pelas para pra pro com sem sob sobre
  e ou mas que se como quando onde porque porquê também já ainda só muito muita muitos muitas mais menos tão tanto
  eu tu ele ela nós vós eles elas você vocês me te lhe nos vos lhes meu minha meus minhas teu tua seu sua seus suas
  nosso nossa este esta isto esse essa isso aquele aquela aquilo aqui ali lá então assim não sim é são foi era ser estar
  está estão ter tem têm tinha vai vou vamos fazer faz feito há tipo cada todo toda todos todas outro outra qual quais
  the a an and or but so if then than that this these those there here of to in on at by for from with without into onto
  over under about as is are was were be been being am do does did done have has had having i you he she it we they me
  him her us them my your his its our their mine yours not no yes just very really also too more most less some any all
  each every what which who whom whose when where why how can could will would shall should may might must let get got
  el la los las un una unos unas del al y o pero que si como cuando donde porque también ya muy más menos yo tú él ella
  nosotros ellos ellas mi tu su sus es son fue era ser estar está están tener tiene hay lo le les se me te nos esto eso
  le les des du et ou mais que qui je tu il elle nous vous ils est sont il lo gli di da per con che non è
  og i at det en et den til er på med for af som de har jeg du han hun vi man ikke var der kan så om fra men min sin dig mig
  sig os jer dem eller hvis når hvor hvad hvem hvordan hvorfor her nu også bare meget mere mest være blive bliver blev
  have havde skal skulle vil ville må kunne ud op ind over under efter før ved mod uden alle hver nogle noget nogen dette
  disse dens dets hans hendes deres vores jeres mit dit sit mine dine sine ja nej lige jo nok vel`
    .split(/\s+/)
    .filter(Boolean),
);

function core(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

export function isStopword(text: string): boolean {
  const c = core(text);
  return c.length < 3 || STOP.has(c);
}

/** Pontuação heurística: quão "forte" é a palavra para ser destacada. */
function score(w: Word, prev: Word | undefined): number {
  const c = core(w.text);
  if (!c || isStopword(w.text)) return 0;
  if (/^\d+$/.test(c)) return 1; // números sozinhos raramente ficam bem em itálico
  let s = Math.min(c.length, 10);
  // Nome próprio no meio da frase ("French", "Maputo").
  if (/^\p{Lu}/u.test(w.text.trim()) && prev && !endsSentence(prev.text)) s += 3;
  // Palavra a seguir a um número ("350 degrees", "quatro ovos") costuma ser a unidade/objeto.
  if (prev && /^\d/.test(core(prev.text))) s += 2;
  // Terminações adverbiais longas são menos visuais.
  if (/(mente|ly)$/.test(c)) s -= 3;
  // Palavra que termina frase/oração tem peso ("lemon.", "eggs,").
  if (endsSentence(w.text) || endsClause(w.text)) s += 1.5;
  // Palavras muito longas ocupam demasiado espaço com a escala maior.
  if (c.length > 12) s -= 2;
  return s;
}

/**
 * Escolhe as palavras-chave automaticamente: cerca de uma a cada N palavras, nunca duas
 * seguidas, sempre dentro da mesma frase. Devolve os ids escolhidos.
 */
export function autoEmphasis(words: Word[], every: number): Set<string> {
  const chosen = new Set<string>();
  const n = Math.max(2, every);
  let i = 0;
  while (i < words.length) {
    // Janela até ao fim da frase ou N palavras.
    let j = i;
    while (j < words.length && j - i < n) {
      j++;
      if (endsSentence(words[j - 1].text)) break;
    }
    let best = -1;
    let bestScore = 0;
    for (let k = i; k < j; k++) {
      const prevChosen = k > 0 && chosen.has(words[k - 1].id);
      const sc = prevChosen ? 0 : score(words[k], words[k - 1]);
      if (sc > bestScore) {
        bestScore = sc;
        best = k;
      }
    }
    if (best >= 0 && bestScore >= 4) chosen.add(words[best].id);
    i = j;
  }
  return chosen;
}

/** Conjunto final de palavras-chave para um estilo: escolhas explícitas ou automáticas. */
export function resolveEmphasis(words: Word[], style: Pick<CaptionStyle, 'emphasisMode' | 'emphasisEvery'>): Set<string> {
  if (style.emphasisMode === 'none') return new Set();
  const explicit = words.some((w) => w.emphasis !== undefined);
  if (explicit) return new Set(words.filter((w) => w.emphasis).map((w) => w.id));
  return autoEmphasis(words, style.emphasisEvery);
}

/** Pede à IA gratuita (Groq) para escolher as palavras-chave; devolve null se não houver. */
export async function aiEmphasis(words: Word[], language: string, every: number): Promise<Set<string> | null> {
  try {
    const res = await fetch('/api/emphasis', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ words: words.map((w) => w.text), language, every }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { indices?: number[] };
    if (!Array.isArray(data.indices)) return null;
    const ids = new Set<string>();
    for (const i of data.indices) if (Number.isInteger(i) && words[i] && !isStopword(words[i].text)) ids.add(words[i].id);
    // Evita palavras-chave seguidas (fica confuso visualmente).
    for (let i = 1; i < words.length; i++) if (ids.has(words[i].id) && ids.has(words[i - 1].id)) ids.delete(words[i].id);
    return ids.size ? ids : null;
  } catch {
    return null;
  }
}
