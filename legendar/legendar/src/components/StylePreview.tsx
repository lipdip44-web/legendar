import { memo, useEffect, useRef } from 'react';
import type { CaptionStyle, Word } from '../lib/types';
import { ensureFont } from '../lib/captions/fonts';
import { layoutCaptions } from '../lib/captions/layout';
import { drawPage, invalidateFontMetrics } from '../lib/captions/render';

const SAMPLE = ['Legendas', 'que', 'prendem', 'a', 'atenção'];

export function sampleWords(texts: string[] = SAMPLE): Word[] {
  return texts.map((text, i) => ({ id: `s${i}`, text, start: i * 0.4, end: i * 0.4 + 0.38 }));
}

const bgCache = new Map<string, Promise<HTMLImageElement>>();
function loadImage(src: string) {
  let p = bgCache.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    bgCache.set(src, p);
  }
  return p;
}

/**
 * Desenha uma amostra do estilo. Usa o mesmo motor de renderização do vídeo final,
 * por isso o que se vê aqui é exatamente o que sai na exportação.
 */
export const StylePreview = memo(function StylePreview({
  style,
  background,
  words,
  activeIndex = 1,
  aspect = 9 / 13,
  videoAspect = 9 / 16,
}: {
  style: CaptionStyle;
  background?: string;
  words?: Word[];
  activeIndex?: number;
  aspect?: number;
  videoAspect?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let alive = true;

    const draw = async () => {
      await ensureFont(style.fontFamily, style.fontWeight);
      invalidateFontMetrics();
      const img = background ? await loadImage(background).catch(() => null) : null;
      if (!alive) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d')!;

      // "Vídeo" virtual 1080 x (1080/videoAspect), recortado para caber no cartão (cover).
      const VW = 1080;
      const VH = Math.round(VW / videoAspect);
      const k = Math.max(cw / VW, ch / VH);
      const ox = (cw - VW * k) / 2;
      const oy = (ch - VH * k) / 2;

      if (img) {
        const ik = Math.max(cw / img.width, ch / img.height);
        ctx.drawImage(img, (cw - img.width * ik) / 2, (ch - img.height * ik) / 2, img.width * ik, img.height * ik);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(0, 0, cw, ch);
      } else {
        const g = ctx.createLinearGradient(0, 0, cw, ch);
        g.addColorStop(0, '#2a2833');
        g.addColorStop(0.55, '#17161c');
        g.addColorStop(1, '#0e0e12');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, cw, ch);
        const r = ctx.createRadialGradient(cw * 0.5, ch * 0.32, 0, cw * 0.5, ch * 0.32, cw * 0.7);
        r.addColorStop(0, 'rgba(165,148,255,0.18)');
        r.addColorStop(1, 'rgba(165,148,255,0)');
        ctx.fillStyle = r;
        ctx.fillRect(0, 0, cw, ch);
      }

      const ws = words ?? sampleWords();
      // Centra a amostra verticalmente para caber em qualquer cartão.
      const st = { ...style, positionY: words ? style.positionY : 0.5 };
      const layout = layoutCaptions(ws, st, VW, VH);
      const page = layout.pages[0];
      if (!page) return;
      const active = ws[Math.min(activeIndex, ws.length - 1)];
      const t = Math.max(active.start + 0.3, page.start + 0.3);
      ctx.save();
      ctx.translate(ox, oy);
      ctx.scale(k, k);
      drawPage(ctx, page, layout, st, Math.min(t, page.end - 0.01), VW, VH, { pixelScale: k });
      ctx.restore();
    };

    void draw();
    const ro = new ResizeObserver(() => void draw());
    ro.observe(canvas);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [style, background, words, activeIndex, aspect, videoAspect]);

  return <canvas ref={ref} />;
});
