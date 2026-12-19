import type { CaptionStyle } from '../types';

// Pontuação a remover nas legendas estilo "short-form". Mantém apóstrofos e hífens internos.
const PUNCT_EDGES = /^[\s"'“”‘’«»¿¡([{]+|[\s"'“”‘’«».,!?;:…)\]}]+$/g;
const SENTENCE_END = /[.!?…]["'”’»)]*$/;

export function displayText(raw: string, style: Pick<CaptionStyle, 'uppercase' | 'removePunctuation'>): string {
  let t = raw.trim();
  if (style.removePunctuation) {
    t = t.replace(PUNCT_EDGES, '');
    if (!t) t = raw.trim();
  }
  if (style.uppercase) t = t.toLocaleUpperCase();
  return t;
}

export function endsSentence(raw: string): boolean {
  return SENTENCE_END.test(raw.trim());
}

export function endsClause(raw: string): boolean {
  return /[,;:]["'”’»)]*$/.test(raw.trim());
}

let counter = 0;
export function wordId(): string {
  counter = (counter + 1) % 1e9;
  return `w${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
