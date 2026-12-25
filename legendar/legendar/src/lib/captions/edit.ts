import type { CaptionPage, Word } from '../types';
import { wordId } from './text';

/** Operações sobre blocos inteiros de legenda (sem mexer nos blocos vizinhos). */
export const pageWords = (p: CaptionPage): Word[] => p.lines.flat().map((w) => w.word);
export const pageKey = (p: CaptionPage): string => p.lines[0][0].word.id;
export const pageText = (p: CaptionPage): string => pageWords(p).map((w) => w.text.trim()).join(' ');
export const findPage = (pages: CaptionPage[], id: string | null): number => (id ? pages.findIndex((p) => p.lines.some((l) => l.some((w) => w.word.id === id))) : -1);

const patch = (words: Word[], by: Map<string, Partial<Word>>) => words.map((w) => (by.has(w.id) ? { ...w, ...by.get(w.id) } : w));
const PIN: Partial<Word> = { breakBefore: true, joinBefore: undefined };

/** Prende o início do bloco seguinte, para as mudanças neste não empurrarem os outros. */
function pinNext(by: Map<string, Partial<Word>>, pages: CaptionPage[], i: number) {
  const next = pages[i + 1];
  if (next) by.set(pageKey(next), PIN);
}

/** Divide o bloco na palavra dita em t (ou a meio, se t for o início do bloco). null = só tem uma palavra. */
export function splitPage(words: Word[], pages: CaptionPage[], i: number, t: number): { words: Word[]; at: Word } | null {
  const ws = pages[i] ? pageWords(pages[i]) : [];
  if (ws.length < 2) return null;
  const at = ws.slice(1).find((w) => w.start >= t - 0.05) ?? ws[Math.floor(ws.length / 2)];
  const by = new Map<string, Partial<Word>>([[at.id, PIN]]);
  pinNext(by, pages, i);
  return { words: patch(words, by), at };
}

/** Junta o bloco ao seguinte. */
export function mergeNext(words: Word[], pages: CaptionPage[], i: number): Word[] | null {
  if (!pages[i + 1]) return null;
  const by = new Map<string, Partial<Word>>();
  pinNext(by, pages, i + 1);
  for (const w of pageWords(pages[i + 1])) by.set(w.id, { breakBefore: undefined, joinBefore: true });
  return patch(words, by);
}

export function removePage(words: Word[], pages: CaptionPage[], i: number): Word[] {
  const gone = new Set(pageWords(pages[i]).map((w) => w.id));
  const by = new Map<string, Partial<Word>>();
  pinNext(by, pages, i);
  return patch(words, by).filter((w) => !gone.has(w.id));
}

/**
 * Texto novo para um bloco. As palavras que não mudaram ficam com os tempos originais;
 * as novas repartem o tempo das que substituíram, conforme o tamanho.
 */
export function retime(orig: Word[], text: string, maxWords: number): Word[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length || !orig.length) return [];
  let a = 0;
  while (a < tokens.length && a < orig.length && tokens[a] === orig[a].text.trim()) a++;
  let b = 0;
  while (b < tokens.length - a && b < orig.length - a && tokens[tokens.length - 1 - b] === orig[orig.length - 1 - b].text.trim()) b++;
  const oldMid = orig.slice(a, orig.length - b);
  const newMid = tokens.slice(a, tokens.length - b);
  let mid: Word[];
  if (newMid.length === oldMid.length) mid = newMid.map((t, i) => ({ ...oldMid[i], text: t }));
  else if (!newMid.length) mid = [];
  else {
    // Palavras só acrescentadas: aproveitam a pausa ou ficam com parte da palavra ao lado.
    let head = orig.slice(0, a);
    let tail = orig.slice(orig.length - b);
    let from = oldMid[0]?.start ?? head[head.length - 1]?.end ?? tail[0].start;
    let to = oldMid[oldMid.length - 1]?.end ?? tail[0]?.start ?? from;
    const need = 0.12 * newMid.length;
    if (to - from < need) {
      const last = head[head.length - 1];
      if (last) {
        from = last.start + (last.end - last.start) / (1 + newMid.length);
        head = [...head.slice(0, -1), { ...last, end: from }];
        to = Math.max(to, last.end);
      } else if (tail[0]) {
        const f = tail[0];
        to = f.start + ((f.end - f.start) * newMid.length) / (1 + newMid.length);
        tail = [{ ...f, start: to }, ...tail.slice(1)];
      }
    }
    const size = newMid.map((t) => t.length + 1);
    const sum = size.reduce((x, y) => x + y, 0);
    let t = from;
    mid = newMid.map((text, i) => {
      const end = t + ((to - from) * size[i]) / sum;
      const w: Word = { id: oldMid[i]?.id ?? wordId(), text, start: t, end, ...(oldMid[i]?.emphasis !== undefined ? { emphasis: oldMid[i].emphasis } : orig.some((o) => o.emphasis !== undefined) ? { emphasis: false } : {}) };
      t = end;
      return w;
    });
    return join([...head, ...mid, ...tail], maxWords);
  }
  const out = [...orig.slice(0, a), ...mid, ...orig.slice(orig.length - b)];
  return out.length === orig.length ? out : join(out, maxWords);
}

/** O bloco editado começa onde começava e fica junto (se não for exageradamente comprido). */
function join(ws: Word[], maxWords: number): Word[] {
  const keep = ws.length <= maxWords + 3;
  return ws.map((w, i) => (i ? { ...w, breakBefore: undefined, joinBefore: keep ? true : undefined } : { ...w, ...PIN }));
}

/** Troca as palavras `gone` por `fresh` (antes de `nextId`, ou no fim) e prende o bloco seguinte. */
export function replaceWords(words: Word[], gone: Set<string>, fresh: Word[], nextId: string | null, pin: boolean): Word[] {
  const rest = words.filter((w) => !gone.has(w.id));
  const at = nextId ? rest.findIndex((w) => w.id === nextId) : -1;
  const i = at < 0 ? rest.length : at;
  const tail = rest.slice(i);
  if (pin && tail.length && at >= 0) tail[0] = { ...tail[0], ...PIN };
  return [...rest.slice(0, i), ...fresh, ...tail];
}
