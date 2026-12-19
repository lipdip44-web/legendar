import type { CaptionPage, CaptionStyle, PageWord } from '../types';
import { fontString } from './fonts';
import { lineWidth, pageAt, setLetterSpacing, type LayoutResult } from './layout';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

export function hexToRgba(hex: string, alpha = 1): string {
  let h = hex.replace('#', '').trim();
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(255,255,255,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Métrica da altura das maiúsculas, por fonte, para centrar o texto opticamente.
const capCache = new Map<string, number>();
function capHeightRatio(ctx: Ctx, style: CaptionStyle): number {
  const k = `${style.fontFamily}|${style.fontWeight}|${style.italic}`;
  let r = capCache.get(k);
  if (r === undefined) {
    ctx.font = fontString(style.fontFamily, style.fontWeight, 100, style.italic);
    const m = ctx.measureText('H');
    r = (m.actualBoundingBoxAscent || 70) / 100;
    if (r > 0.3) capCache.set(k, r); // só guarda quando a fonte já carregou
  }
  return r;
}

export function invalidateFontMetrics() {
  capCache.clear();
}

export interface RenderOptions {
  /** Píxeis do canvas por píxel do vídeo (para sombras, que ignoram a transformação). */
  pixelScale: number;
}

/**
 * Desenha as legendas do instante t. O contexto deve estar em unidades de píxeis do vídeo
 * (ou seja, já escalado por pixelScale).
 */
export function drawCaptions(
  ctx: Ctx,
  layout: LayoutResult,
  style: CaptionStyle,
  t: number,
  videoW: number,
  videoH: number,
  opts: RenderOptions,
): void {
  const page = pageAt(layout.pages, t);
  if (!page) return;
  drawPage(ctx, page, layout, style, t, videoW, videoH, opts);
}

export function drawPage(
  ctx: Ctx,
  page: CaptionPage,
  layout: LayoutResult,
  style: CaptionStyle,
  t: number,
  videoW: number,
  videoH: number,
  opts: RenderOptions,
) {
  const fs = layout.fontPx;
  const lh = fs * style.lineHeight;
  const nLines = page.lines.length;
  const blockH = nLines * lh;
  const margin = videoH * 0.04;
  let centerY = style.positionY * videoH;
  centerY = Math.min(Math.max(centerY, margin + blockH / 2), videoH - margin - blockH / 2);
  const top = centerY - blockH / 2;
  const cap = capHeightRatio(ctx, style) * fs;

  // ---- Animação do bloco ----
  const since = t - page.start;
  let alpha = 1;
  let scale = 1;
  let dy = 0;
  switch (style.pageAnimation) {
    case 'pop': {
      const p = clamp01(since / 0.16);
      scale = 0.72 + 0.28 * easeOutBack(p);
      alpha = clamp01(since / 0.06);
      break;
    }
    case 'bounce': {
      const p = clamp01(since / 0.24);
      dy = (1 - easeOutBack(p)) * fs * 0.45;
      scale = 0.88 + 0.12 * easeOutBack(p);
      alpha = clamp01(since / 0.06);
      break;
    }
    case 'slide': {
      const p = easeOutCubic(clamp01(since / 0.2));
      dy = (1 - p) * fs * 0.5;
      alpha = p;
      break;
    }
    case 'fade':
      alpha = easeOutCubic(clamp01(since / 0.15));
      break;
    default:
      break;
  }
  if (alpha <= 0) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  if (scale !== 1 || dy !== 0) {
    ctx.translate(videoW / 2, centerY + dy);
    ctx.scale(scale, scale);
    ctx.translate(-videoW / 2, -centerY);
  }
  ctx.font = fontString(style.fontFamily, style.fontWeight, fs, style.italic);
  setLetterSpacing(ctx, style.letterSpacing * fs);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const allWords = page.lines.flat();
  const activeIdx = activeWordIndex(allWords, t, page.end);

  // Linhas: limita à largura máxima encolhendo se alguma palavra sozinha for maior.
  const maxLinePx = style.maxWidth * videoW;
  let idx = 0;
  for (let li = 0; li < nLines; li++) {
    const line = page.lines[li];
    const lw = lineWidth(line);
    const fit = lw > maxLinePx * 1.02 ? maxLinePx / lw : 1;
    const lineCenterY = top + lh * li + lh / 2;
    const baseline = lineCenterY + cap / 2;
    const x0 = videoW / 2 - (lw * fit) / 2;

    ctx.save();
    if (fit !== 1) {
      ctx.translate(x0, lineCenterY);
      ctx.scale(fit, fit);
      ctx.translate(-x0, -lineCenterY);
    }

    if (style.lineBackground) {
      const padX = fs * 0.32;
      const padY = fs * 0.16;
      ctx.fillStyle = hexToRgba(style.lineBackgroundColor, style.lineBackgroundOpacity);
      roundRect(ctx, x0 - padX, lineCenterY - lh / 2 - padY / 2 + fs * 0.04, lw + padX * 2, lh + padY, fs * 0.22);
      ctx.fill();
    }

    for (const pw of line) {
      drawWord(ctx, pw, idx, activeIdx, style, t, x0, baseline, cap, fs, opts);
      idx++;
    }
    ctx.restore();
  }
  ctx.restore();
}

/** A palavra ativa é a última que já começou; fica ativa até a seguinte começar. */
function activeWordIndex(words: PageWord[], t: number, pageEnd: number): number {
  let a = -1;
  for (let i = 0; i < words.length; i++) {
    if (t >= words[i].word.start) a = i;
    else break;
  }
  if (a === -1) return -1;
  const w = words[a].word;
  const next = words[a + 1];
  const until = next ? next.word.start : Math.max(w.end, pageEnd);
  return t < until ? a : -1;
}

function drawWord(
  ctx: Ctx,
  pw: PageWord,
  i: number,
  activeIdx: number,
  style: CaptionStyle,
  t: number,
  lineX: number,
  baseline: number,
  cap: number,
  fs: number,
  opts: RenderOptions,
) {
  const w = pw.word;
  const spoken = t >= w.start;
  const isActive = i === activeIdx;

  let wordScale = 1;
  let wordAlpha = 1;
  if (style.wordAnimation === 'reveal' && !spoken) return;
  if (style.wordAnimation === 'pop') {
    if (!spoken) return;
    const p = clamp01((t - w.start) / 0.14);
    wordScale *= 0.55 + 0.45 * easeOutBack(p);
    wordAlpha = clamp01((t - w.start) / 0.05);
  }
  if (isActive && style.activeScale !== 1) {
    const p = easeOutCubic(clamp01((t - w.start) / 0.1));
    wordScale *= 1 + (style.activeScale - 1) * p;
  }

  let fill = style.textColor;
  if (style.highlightMode === 'color' && isActive) fill = style.highlightColor;
  if (style.highlightMode === 'karaoke') fill = spoken ? style.highlightColor : style.upcomingColor;
  if (style.highlightMode === 'box' && isActive) fill = style.highlightTextColor;

  const x = lineX + pw.x;
  const cx = x + pw.width / 2;
  const cy = baseline - cap / 2;

  ctx.save();
  if (wordAlpha < 1) ctx.globalAlpha *= wordAlpha;
  if (wordScale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(wordScale, wordScale);
    ctx.translate(-cx, -cy);
  }

  if (style.highlightMode === 'box' && isActive) {
    const padX = fs * 0.16;
    const padY = fs * 0.2;
    ctx.fillStyle = style.highlightColor;
    roundRect(ctx, x - padX, cy - cap / 2 - padY, pw.width + padX * 2, cap + padY * 2, fs * 0.18);
    ctx.fill();
  }

  const hasShadow = style.shadowOpacity > 0.01;
  const applyShadow = () => {
    // A sombra é em píxeis do canvas: multiplica pela escala atual.
    const s = opts.pixelScale * wordScale;
    ctx.shadowColor = hexToRgba(style.shadowColor, style.shadowOpacity);
    ctx.shadowBlur = style.shadowBlur * fs * s;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = style.shadowOffsetY * fs * s;
  };
  const clearShadow = () => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };

  const boxed = style.highlightMode === 'box' && isActive;
  if (style.strokeWidth > 0.001 && !boxed) {
    if (hasShadow) applyShadow();
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = style.strokeWidth * fs * 2;
    ctx.strokeText(pw.display, x, baseline);
    clearShadow();
  } else if (hasShadow && !boxed) {
    applyShadow();
  }
  ctx.fillStyle = fill;
  ctx.fillText(pw.display, x, baseline);
  clearShadow();
  ctx.restore();
}
