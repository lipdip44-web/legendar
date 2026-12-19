import type { CaptionPage, CaptionStyle, PageWord, Word } from '../types';
import { fontString } from './fonts';
import { displayText, endsClause, endsSentence } from './text';

/** Pausa (s) a partir da qual se começa sempre um bloco novo. */
const GAP_BREAK = 0.65;
/** Quanto tempo um bloco fica no ecrã depois da última palavra, se houver silêncio. */
const HOLD_AFTER = 0.35;
const MIN_PAGE = 0.3;

let measureCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function ctx2d() {
  if (!measureCtx) {
    measureCtx =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(8, 8).getContext('2d')!
        : document.createElement('canvas').getContext('2d')!;
  }
  return measureCtx;
}

export interface LayoutResult {
  pages: CaptionPage[];
  fontPx: number;
  spacePx: number;
}

/**
 * Agrupa as palavras em blocos e quebra-os em linhas, medindo o texto real
 * na resolução do vídeo (as unidades são píxeis do vídeo).
 */
export function layoutCaptions(words: Word[], style: CaptionStyle, videoW: number, videoH: number): LayoutResult {
  const ctx = ctx2d();
  const fontPx = style.fontSize * videoH;
  ctx.font = fontString(style.fontFamily, style.fontWeight, fontPx, style.italic);
  setLetterSpacing(ctx, style.letterSpacing * fontPx);
  const spacePx = ctx.measureText(' ').width + style.letterSpacing * fontPx;
  const maxLinePx = style.maxWidth * videoW;

  const widthCache = new Map<string, number>();
  const measure = (s: string) => {
    let w = widthCache.get(s);
    if (w === undefined) {
      w = ctx.measureText(s).width;
      widthCache.set(s, w);
    }
    return w;
  };

  const items = words
    .filter((w) => w.text.trim().length > 0)
    .map((w) => {
      const display = displayText(w.text, style);
      return { word: w, display, width: measure(display) };
    });

  const wrap = (group: typeof items): PageWord[][] => {
    const lines: PageWord[][] = [];
    let line: PageWord[] = [];
    let lineW = 0;
    for (const it of group) {
      const add = line.length ? spacePx + it.width : it.width;
      if (line.length && lineW + add > maxLinePx) {
        lines.push(line);
        line = [];
        lineW = 0;
      }
      line.push({ word: it.word, display: it.display, x: 0, width: it.width });
      lineW += line.length > 1 ? spacePx + it.width : it.width;
    }
    if (line.length) lines.push(line);
    // Posições x relativas ao início da linha
    for (const l of lines) {
      let x = 0;
      for (const pw of l) {
        pw.x = x;
        x += pw.width + spacePx;
      }
    }
    return lines;
  };

  const pages: CaptionPage[] = [];
  let group: typeof items = [];

  const flush = () => {
    if (!group.length) return;
    pages.push({ start: group[0].word.start, end: group[group.length - 1].word.end, lines: wrap(group) });
    group = [];
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const prev = group[group.length - 1];
    if (prev) {
      const gap = it.word.start - prev.word.end;
      const tooMany = group.length >= style.maxWords;
      const sentence = endsSentence(prev.word.text);
      // Numa vírgula só quebra se o bloco já tiver pelo menos metade das palavras.
      const clause = endsClause(prev.word.text) && group.length >= Math.ceil(style.maxWords / 2) && style.maxWords > 2;
      const overflow = !tooMany && wrap([...group, it]).length > style.maxLines;
      if (it.word.breakBefore || tooMany || gap > GAP_BREAK || sentence || clause || overflow) flush();
    }
    group.push(it);
  }
  flush();

  // Tempos dos blocos: encosta ao seguinte quando a pausa é curta, evita piscar.
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const next = pages[i + 1];
    let end = p.end + HOLD_AFTER;
    if (next) {
      if (next.start - p.end < GAP_BREAK) end = next.start;
      end = Math.min(end, next.start);
    }
    p.end = Math.max(end, p.start + MIN_PAGE);
    if (next && p.end > next.start) p.end = next.start;
  }

  return { pages, fontPx, spacePx };
}

export function lineWidth(line: PageWord[]): number {
  if (!line.length) return 0;
  const last = line[line.length - 1];
  return last.x + last.width;
}

export function setLetterSpacing(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, px: number) {
  const c = ctx as unknown as { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = `${px.toFixed(2)}px`;
}

/** Encontra o bloco ativo no instante t (pesquisa binária). */
export function pageAt(pages: CaptionPage[], t: number): CaptionPage | null {
  let lo = 0;
  let hi = pages.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const p = pages[mid];
    if (t < p.start) hi = mid - 1;
    else if (t >= p.end) lo = mid + 1;
    else return p;
  }
  return null;
}

/**
 * Layout com linhas fixas (usado para comparar com o frame de referência):
 * cada linha recebida fica numa linha, sem reagrupar.
 */
export function layoutFixedLines(lines: string[], style: CaptionStyle, _videoW: number, videoH: number): { layout: LayoutResult; words: Word[] } {
  const ctx = ctx2d();
  const fontPx = style.fontSize * videoH;
  ctx.font = fontString(style.fontFamily, style.fontWeight, fontPx, style.italic);
  setLetterSpacing(ctx, style.letterSpacing * fontPx);
  const spacePx = ctx.measureText(' ').width + style.letterSpacing * fontPx;
  const words: Word[] = [];
  const pageLines: PageWord[][] = [];
  let t = 0;
  for (const line of lines) {
    const row: PageWord[] = [];
    let x = 0;
    for (const text of line.split(/\s+/).filter(Boolean)) {
      const word: Word = { id: `f${words.length}`, text, start: t, end: t + 0.3 };
      t += 0.3;
      words.push(word);
      const display = displayText(text, style);
      const width = ctx.measureText(display).width;
      row.push({ word, display, x, width });
      x += width + spacePx;
    }
    if (row.length) pageLines.push(row);
  }
  return { layout: { pages: [{ start: 0, end: t + 1, lines: pageLines }], fontPx, spacePx }, words };
}
