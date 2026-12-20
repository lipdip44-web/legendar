import type { CaptionPage, CaptionStyle, PageWord } from '../types';
import { blockRect, pageAt, setLetterSpacing, type LayoutResult } from './layout';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);
const easeOutBack = (x: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

/** Duração das animações de entrada (segundos). */
export const ANIM = { page: 0.2, word: 0.24 };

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

/** Mantido por compatibilidade: as métricas agora vêm do layout. */
export function invalidateFontMetrics() {}

const supportsFilter = (() => {
  try {
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
    return !!c && 'filter' in c;
  } catch {
    return false;
  }
})();

export interface RenderOptions {
  /** Píxeis do canvas por píxel do vídeo (para sombras, que ignoram a transformação). */
  pixelScale: number;
  /** Desenha uma moldura à volta do bloco (edição). */
  outline?: boolean;
}

/**
 * Desenha as legendas do instante t. O contexto deve estar em unidades de píxeis do vídeo.
 */
export function drawCaptions(ctx: Ctx, layout: LayoutResult, style: CaptionStyle, t: number, videoW: number, videoH: number, opts: RenderOptions): void {
  const page = pageAt(layout.pages, t);
  if (!page) return;
  drawPage(ctx, page, layout, style, t, videoW, videoH, opts);
}

export function drawPage(ctx: Ctx, page: CaptionPage, layout: LayoutResult, style: CaptionStyle, t: number, videoW: number, videoH: number, opts: RenderOptions) {
  const fs = layout.fontPx;
  const rect = blockRect(page, style, videoW, videoH);
  const fit = page.blockWidth > rect.w * 1.001 ? rect.w / page.blockWidth : 1;

  // ---- Animação do bloco ----
  const since = t - page.start;
  let alpha = 1;
  let scale = 1;
  let dy = 0;
  switch (style.pageAnimation) {
    case 'pop': {
      const p = clamp01(since / ANIM.page);
      scale = 0.6 + 0.4 * easeOutBack(p);
      alpha = clamp01(since / 0.07);
      break;
    }
    case 'bounce': {
      const p = clamp01(since / (ANIM.page * 1.4));
      dy = (1 - easeOutBack(p)) * fs * 0.8;
      scale = 0.85 + 0.15 * easeOutBack(p);
      alpha = clamp01(since / 0.07);
      break;
    }
    case 'slide': {
      const p = easeOutCubic(clamp01(since / ANIM.page));
      dy = (1 - p) * fs * 0.9;
      alpha = p;
      break;
    }
    case 'fade':
      alpha = easeOutCubic(clamp01(since / ANIM.page));
      break;
    default:
      break;
  }
  if (alpha <= 0) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  if (scale !== 1 || dy !== 0 || fit !== 1) {
    ctx.translate(rect.cx, rect.cy + dy);
    ctx.scale(scale * fit, scale * fit);
    ctx.translate(-rect.cx, -rect.cy);
  }
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const top = rect.cy - page.blockHeight / 2;
  const blockLeft = rect.cx - page.blockWidth / 2;
  const allWords = page.lines.flat();
  const activeIdx = activeWordIndex(allWords, t, page.end);

  let idx = 0;
  page.lines.forEach((line, li) => {
    const lw = page.lineWidths[li];
    const ls = page.lineScales?.[li] ?? 1;
    const baseline = top + page.baselines[li];
    const x0 = style.textAlign === 'left' ? blockLeft : rect.cx - lw / 2;

    // Cada linha é desenhada num referencial próprio (origem na linha de base), já escalado.
    ctx.save();
    ctx.translate(x0, baseline);
    if (ls !== 1) ctx.scale(ls, ls);
    if (style.lineBackground) {
      const natural = lw / ls;
      const capTop = -Math.max(...line.map((p) => p.sizePx)) * 0.78;
      const padX = fs * 0.34;
      const padY = fs * 0.2;
      ctx.fillStyle = hexToRgba(style.lineBackgroundColor, style.lineBackgroundOpacity);
      roundRect(ctx, -padX, capTop - padY, natural + padX * 2, -capTop + fs * 0.24 + padY * 2, fs * 0.24);
      ctx.fill();
    }
    for (const pw of line) {
      drawWord(ctx, pw, idx, activeIdx, style, t, 0, 0, fs, opts.pixelScale * scale * fit * ls);
      idx++;
    }
    ctx.restore();
  });
  ctx.restore();

  if (opts.outline) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 214, 255, 0.95)';
    ctx.lineWidth = 2 / opts.pixelScale;
    ctx.setLineDash([6 / opts.pixelScale, 4 / opts.pixelScale]);
    const pad = fs * 0.25;
    ctx.strokeRect(rect.x - pad, rect.y - pad, rect.w + pad * 2, rect.h + pad * 2);
    ctx.restore();
  }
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

function drawWord(ctx: Ctx, pw: PageWord, i: number, activeIdx: number, style: CaptionStyle, t: number, lineX: number, baseline: number, fs: number, pixelScale: number) {
  const w = pw.word;
  const since = t - w.start;
  const spoken = since >= 0;
  const isActive = i === activeIdx;
  const size = pw.sizePx;

  let wordScale = 1;
  let wordAlpha = 1;
  let wordDy = 0;
  let blur = 0;
  switch (style.wordAnimation) {
    case 'reveal':
      if (!spoken) return;
      break;
    case 'fade': {
      if (!spoken) return;
      const p = easeOutCubic(clamp01(since / ANIM.word));
      wordAlpha = p;
      blur = (1 - p) * size * 0.06;
      break;
    }
    case 'rise': {
      if (!spoken) return;
      const p = easeOutCubic(clamp01(since / ANIM.word));
      wordAlpha = p;
      wordDy = (1 - p) * size * 0.35;
      break;
    }
    case 'pop': {
      if (!spoken) return;
      const p = clamp01(since / ANIM.word);
      wordScale = 0.5 + 0.5 * easeOutBack(p);
      wordAlpha = clamp01(since / 0.06);
      break;
    }
    default:
      break;
  }
  if (wordAlpha <= 0.001) return;
  if (isActive && style.activeScale !== 1) {
    const p = easeOutCubic(clamp01(since / 0.1));
    wordScale *= 1 + (style.activeScale - 1) * p;
  }

  let fill = pw.emphasis ? style.emphasisColor : style.textColor;
  if (style.highlightMode === 'color' && isActive) fill = style.highlightColor;
  if (style.highlightMode === 'karaoke') fill = spoken ? style.highlightColor : style.upcomingColor;
  if (style.highlightMode === 'box' && isActive) fill = style.highlightTextColor;

  const x = lineX + pw.x;
  const capH = size * 0.7;
  const cx = x + pw.width / 2;
  const cy = baseline - capH / 2;

  ctx.save();
  ctx.font = pw.font;
  setLetterSpacing(ctx, pw.letterSpacingPx);
  if (wordAlpha < 1) ctx.globalAlpha *= wordAlpha;
  if (wordDy) ctx.translate(0, wordDy);
  if (wordScale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(wordScale, wordScale);
    ctx.translate(-cx, -cy);
  }
  if (blur > 0.3 && supportsFilter) ctx.filter = `blur(${(blur * pixelScale).toFixed(2)}px)`;

  const boxed = style.highlightMode === 'box' && isActive;
  if (boxed) {
    const padX = fs * 0.16;
    const padY = fs * 0.2;
    ctx.fillStyle = style.highlightColor;
    roundRect(ctx, x - padX, baseline - capH - padY, pw.width + padX * 2, capH + padY * 2, fs * 0.18);
    ctx.fill();
  }

  const hasShadow = style.shadowOpacity > 0.01 && !boxed;
  const s = pixelScale * wordScale;
  const applyShadow = () => {
    // A sombra é em píxeis do canvas: multiplica pela escala atual.
    ctx.shadowColor = hexToRgba(style.shadowColor, Math.min(1, style.shadowOpacity));
    ctx.shadowBlur = style.shadowBlur * fs * s;
    ctx.shadowOffsetX = (style.shadowOffsetX ?? 0) * fs * s;
    ctx.shadowOffsetY = style.shadowOffsetY * fs * s;
  };
  const clearShadow = () => {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  };

  // Halo "neon" suave (medido pixel a pixel nos vídeos de referência): por baixo a sombra
  // escura larga, por cima um brilho claro estreito junto às letras, e só depois as letras.
  const glowLayer = (style.glowOpacity ?? 0) > 0.01 && !boxed;
  const glowHere = glowLayer && (!style.glowOnlyEmphasis || pw.emphasis);
  const shadowFirst = hasShadow && style.strokeWidth <= 0.001;
  {
    // Sombra escura: opacidade acima de 1 = duas camadas (sombra mais densa, como no vídeo).
    if (shadowFirst) {
      const passes = style.shadowOpacity > 1 ? 2 : 1;
      ctx.shadowColor = hexToRgba(style.shadowColor, Math.min(1, style.shadowOpacity / passes));
      ctx.shadowBlur = style.shadowBlur * fs * s;
      ctx.shadowOffsetX = (style.shadowOffsetX ?? 0) * fs * s;
      ctx.shadowOffsetY = style.shadowOffsetY * fs * s;
      ctx.fillStyle = fill;
      for (let k = 0; k < passes; k++) ctx.fillText(pw.display, x, baseline);
      clearShadow();
    }
    if (glowHere) {
      ctx.shadowColor = hexToRgba(style.glowColor || '#ffffff', Math.min(1, style.glowOpacity));
      ctx.shadowBlur = (style.glowBlur ?? 0.4) * fs * s;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = fill;
      for (let k = 0; k < 3; k++) ctx.fillText(pw.display, x, baseline);
      clearShadow();
    }
  }

  if (style.strokeWidth > 0.001 && !boxed) {
    if (hasShadow) applyShadow();
    ctx.strokeStyle = style.strokeColor;
    ctx.lineWidth = style.strokeWidth * fs * 2;
    ctx.strokeText(pw.display, x, baseline);
    clearShadow();
  } else if (hasShadow && !shadowFirst) {
    applyShadow();
  }
  ctx.fillStyle = fill;
  ctx.fillText(pw.display, x, baseline);
  ctx.restore();
}
