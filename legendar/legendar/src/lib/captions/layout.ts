import type { CaptionPage, CaptionStyle, PageWord, Word } from '../types';
import { fontString } from './fonts';
import { displayText, endsClause, endsSentence } from './text';
import { resolveEmphasis } from './emphasis';

/** Pausa (s) a partir da qual se começa sempre um bloco novo. */
const GAP_BREAK = 0.65;
/** Quanto tempo um bloco fica no ecrã depois da última palavra, se houver silêncio. */
const HOLD_AFTER = 0.35;
const MIN_PAGE = 0.3;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

let measureCtx: Ctx | null = null;
function ctx2d(): Ctx {
  if (!measureCtx) {
    measureCtx =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(8, 8).getContext('2d')!
        : document.createElement('canvas').getContext('2d')!;
  }
  return measureCtx;
}

export function setLetterSpacing(ctx: Ctx, px: number) {
  const c = ctx as unknown as { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = `${px.toFixed(2)}px`;
}

export interface LayoutResult {
  pages: CaptionPage[];
  fontPx: number;
  spacePx: number;
}

interface Item {
  word: Word;
  display: string;
  width: number;
  emphasis: boolean;
  font: string;
  sizePx: number;
  letterSpacingPx: number;
  cap: number;
}

/** Mede texto com cache (por fonte + espaçamento). */
class Measurer {
  private cache = new Map<string, number>();
  private caps = new Map<string, number>();
  constructor(private ctx: Ctx) {}
  width(font: string, ls: number, text: string): number {
    const k = `${font}|${ls}|${text}`;
    let w = this.cache.get(k);
    if (w === undefined) {
      this.ctx.font = font;
      setLetterSpacing(this.ctx, ls);
      w = this.ctx.measureText(text).width;
      // letterSpacing acrescenta espaço depois da última letra; retira-o.
      if (ls && text.length) w -= ls;
      this.cache.set(k, w);
    }
    return w;
  }
  /** Altura das maiúsculas (px) desta fonte. */
  cap(font: string, sizePx: number): number {
    let r = this.caps.get(font);
    if (r === undefined) {
      this.ctx.font = font;
      setLetterSpacing(this.ctx, 0);
      const m = this.ctx.measureText('H');
      r = (m.actualBoundingBoxAscent || sizePx * 0.72) / sizePx;
      if (r > 0.3 && r < 1.2) this.caps.set(font, r);
    }
    return r * sizePx;
  }
}

function buildItems(words: Word[], style: CaptionStyle, videoH: number, m: Measurer): Item[] {
  const fs = style.fontSize * videoH;
  const baseFont = fontString(style.fontFamily, style.fontWeight, fs, style.italic);
  const baseLs = style.letterSpacing * fs;
  const efs = fs * style.emphasisScale;
  const empFont = fontString(style.emphasisFontFamily, style.emphasisFontWeight, efs, style.emphasisItalic);
  const empLs = style.emphasisLetterSpacing * efs;
  const emphasis = resolveEmphasis(words, style);

  return words
    .filter((w) => w.text.trim().length > 0)
    .map((w) => {
      const display = displayText(w.text, style);
      const e = emphasis.has(w.id);
      const font = e ? empFont : baseFont;
      const ls = e ? empLs : baseLs;
      const size = e ? efs : fs;
      return { word: w, display, width: m.width(font, ls, display), emphasis: e, font, sizePx: size, letterSpacingPx: ls, cap: m.cap(font, size) };
    });
}

/**
 * Agrupa as palavras em blocos e quebra-os em linhas, medindo o texto real
 * na resolução do vídeo (as unidades são píxeis do vídeo).
 */
export function layoutCaptions(words: Word[], style: CaptionStyle, videoW: number, videoH: number): LayoutResult {
  const m = new Measurer(ctx2d());
  const fs = style.fontSize * videoH;
  const spacePx = m.width(fontString(style.fontFamily, style.fontWeight, fs, style.italic), 0, ' ') + style.letterSpacing * fs;
  const maxLinePx = style.maxWidth * videoW;
  const items = buildItems(words, style, videoH, m);

  const shrink = style.lineFit === 'shrink';
  const wrap = (group: Item[]): Item[][] => {
    const lines: Item[][] = [];
    let line: Item[] = [];
    let lineW = 0;
    for (const it of group) {
      const add = line.length ? spacePx + it.width : it.width;
      const prev = line[line.length - 1];
      // shrink: linhas = frases curtas (quebra por nº de palavras ou numa vírgula);
      // uma linha muito comprida também quebra, para não ficar minúscula.
      const breakHere = shrink
        ? !!prev && (line.length >= style.wordsPerLine || (endsClause(prev.word.text) && line.length >= 2) || lineW + add > maxLinePx * 1.7)
        : !!prev && lineW + add > maxLinePx;
      if (breakHere) {
        lines.push(line);
        line = [];
        lineW = 0;
      }
      line.push(it);
      lineW += line.length > 1 ? spacePx + it.width : it.width;
    }
    if (line.length) lines.push(line);
    return lines;
  };

  const pages: CaptionPage[] = [];
  let group: Item[] = [];
  const flush = () => {
    if (!group.length) return;
    pages.push(buildPage(wrap(group), style, fs, spacePx, m, maxLinePx));
    group = [];
  };

  for (const it of items) {
    const prev = group[group.length - 1];
    if (prev) {
      const gap = it.word.start - prev.word.end;
      const tooMany = group.length >= style.maxWords;
      const sentence = endsSentence(prev.word.text);
      // Numa vírgula só quebra se o bloco já tiver pelo menos metade das palavras.
      const clause = !shrink && endsClause(prev.word.text) && group.length >= Math.ceil(style.maxWords / 2) && style.maxWords > 2;
      const overflow = !tooMany && wrap([...group, it]).length > style.maxLines;
      // Junção pedida à mão: vale mais do que as regras automáticas (nos estilos de 1-2 palavras não se aplica).
      const joined = it.word.joinBefore && style.maxWords > 2 && group.length < style.maxWords * 2;
      if (it.word.breakBefore) flush();
      else if (!joined && (tooMany || gap > GAP_BREAK || sentence || clause || overflow)) flush();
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
  return { pages, fontPx: fs, spacePx };
}

/** Calcula posições das palavras e as linhas de base (tipografia com tamanhos mistos). */
function buildPage(lines: Item[][], style: CaptionStyle, fs: number, spacePx: number, m: Measurer, maxLinePx: number): CaptionPage {
  const pageLines: PageWord[][] = [];
  const lineWidths: number[] = [];
  const lineScales: number[] = [];
  const baselines: number[] = [];
  const baseCap = m.cap(fontString(style.fontFamily, style.fontWeight, fs, style.italic), fs);
  const advance = fs * style.lineHeight;
  let baseline = 0;
  lines.forEach((line, li) => {
    let x = 0;
    const row: PageWord[] = line.map((it) => {
      const pw: PageWord = {
        word: it.word,
        display: it.display,
        x,
        width: it.width,
        emphasis: it.emphasis,
        font: it.font,
        sizePx: it.sizePx,
        letterSpacingPx: it.letterSpacingPx,
      };
      x += it.width + spacePx;
      return pw;
    });
    const natural = x - spacePx;
    const scale = style.lineFit === 'shrink' && natural > maxLinePx ? maxLinePx / natural : 1;
    const cap = Math.max(...line.map((it) => it.cap)) * scale;
    if (li === 0) baseline = cap;
    else {
      // Entrelinha normal; uma palavra-chave alta só empurra a linha em parte
      // (as maiúsculas grandes podem ocupar o espaço dos descendentes de cima).
      const extra = Math.max(0, cap - baseCap * 1.15) * 0.45;
      baseline += advance * Math.max(scale, lineScales[li - 1] ?? 1) + extra;
    }
    baselines.push(baseline);
    lineWidths.push(natural * scale);
    lineScales.push(scale);
    pageLines.push(row);
  });
  const blockHeight = baseline + fs * 0.24 * (lineScales[lineScales.length - 1] ?? 1);
  return {
    start: lines[0][0].word.start,
    end: lines[lines.length - 1][lines[lines.length - 1].length - 1].word.end,
    lines: pageLines,
    lineWidths,
    lineScales,
    baselines,
    blockWidth: Math.max(...lineWidths),
    blockHeight,
  };
}

/** Rectângulo do bloco no vídeo (px), já com a posição do estilo aplicada. */
export function blockRect(page: CaptionPage, style: CaptionStyle, videoW: number, videoH: number) {
  const margin = videoH * 0.03;
  const maxW = style.maxWidth * videoW;
  const w = Math.min(page.blockWidth, maxW);
  const h = page.blockHeight;
  // A posição pode referir-se ao centro, ao topo (o bloco cresce para baixo) ou à base.
  const a = style.positionY * videoH;
  let cy = style.anchorY === 'top' ? a + h / 2 : style.anchorY === 'bottom' ? a - h / 2 : a;
  cy = Math.min(Math.max(cy, margin + h / 2), videoH - margin - h / 2);
  let cx = style.positionX * videoW;
  cx = Math.min(Math.max(cx, w / 2 + videoW * 0.02), videoW - w / 2 - videoW * 0.02);
  return { x: cx - w / 2, y: cy - h / 2, w, h, cx, cy };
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

/** Bloco mais próximo de t (para mostrar algo ao arrastar a legenda numa pausa). */
export function nearestPage(pages: CaptionPage[], t: number): CaptionPage | null {
  let best: CaptionPage | null = null;
  let bd = Infinity;
  for (const p of pages) {
    const d = t < p.start ? p.start - t : t >= p.end ? t - p.end : 0;
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/**
 * Layout com linhas fixas (usado para comparar com o frame de referência):
 * cada linha recebida fica numa linha, sem reagrupar. Palavras marcadas com *asteriscos*
 * ficam como palavra-chave.
 */
export function layoutFixedLines(lines: string[], style: CaptionStyle, _videoW: number, videoH: number): { layout: LayoutResult; words: Word[] } {
  const m = new Measurer(ctx2d());
  const fs = style.fontSize * videoH;
  const spacePx = m.width(fontString(style.fontFamily, style.fontWeight, fs, style.italic), 0, ' ') + style.letterSpacing * fs;
  const words: Word[] = [];
  const perLine: Word[][] = [];
  let t = 0;
  for (const line of lines) {
    const row: Word[] = [];
    for (const raw of line.split(/\s+/).filter(Boolean)) {
      const emph = /^\*.+\*[^\p{L}]*$/u.test(raw);
      const text = raw.replace(/\*/g, '');
      const word: Word = { id: `f${words.length}`, text, start: t, end: t + 0.3, emphasis: emph };
      t += 0.3;
      words.push(word);
      row.push(word);
    }
    if (row.length) perLine.push(row);
  }
  const all = buildItems(words, style, videoH, m);
  const byId = new Map(all.map((i) => [i.word.id, i]));
  const page = buildPage(
    perLine.map((r) => r.map((w) => byId.get(w.id)!)),
    style,
    fs,
    spacePx,
    m,
    style.maxWidth * _videoW,
  );
  page.end = t + 1;
  return { layout: { pages: [page], fontPx: fs, spacePx }, words };
}
