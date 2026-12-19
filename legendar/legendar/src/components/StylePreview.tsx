import { memo, useEffect, useRef, useState } from 'react';
import type { CaptionStyle, Word } from '../lib/types';
import { ensureStyleFonts } from '../lib/captions/fonts';
import { layoutCaptions } from '../lib/captions/layout';
import { drawPage } from '../lib/captions/render';

const SAMPLE = ['Legendas', 'que', 'prendem', 'a', 'atenção.'];
const STEP = 0.32;

export function sampleWords(texts: string[] = SAMPLE): Word[] {
  // Palavra-chave fixa na amostra ("atenção"), para os cartões ficarem legíveis e iguais entre si.
  const key = texts === SAMPLE ? texts.length - 1 : -1;
  return texts.map((text, i) => ({ id: `s${i}`, text, start: 0.15 + i * STEP, end: 0.15 + i * STEP + STEP * 0.9, ...(key >= 0 ? { emphasis: i === key } : {}) }));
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
 * Amostra do estilo desenhada com o mesmo motor do vídeo final.
 * Ao passar o rato, a animação toca em ciclo.
 */
export const StylePreview = memo(function StylePreview({
  style,
  background,
  words,
  videoAspect = 9 / 16,
  hoverPlay = true,
}: {
  style: CaptionStyle;
  background?: string;
  words?: Word[];
  videoAspect?: number;
  hoverPlay?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let alive = true;
    let raf = 0;
    let img: HTMLImageElement | null = null;
    const ws = words ?? sampleWords();
    const st = { ...style, positionY: words ? style.positionY : 0.5, positionX: 0.5 };
    const VW = 1080;
    const VH = Math.round(VW / videoAspect);
    let layout: ReturnType<typeof layoutCaptions> | null = null;

    const frame = (t: number) => {
      if (!alive || !layout) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cw = Math.max(1, Math.round(rect.width * dpr));
      const ch = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (img) {
        const ik = Math.max(cw / img.width, ch / img.height);
        ctx.drawImage(img, (cw - img.width * ik) / 2, (ch - img.height * ik) / 2, img.width * ik, img.height * ik);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fillRect(0, 0, cw, ch);
      } else {
        const g = ctx.createLinearGradient(0, 0, 0, ch);
        g.addColorStop(0, '#3a3d42');
        g.addColorStop(1, '#1c1d20');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, cw, ch);
        const r = ctx.createRadialGradient(cw * 0.5, ch * 0.3, 0, cw * 0.5, ch * 0.3, cw * 0.8);
        r.addColorStop(0, 'rgba(95,216,236,0.16)');
        r.addColorStop(1, 'rgba(95,216,236,0)');
        ctx.fillStyle = r;
        ctx.fillRect(0, 0, cw, ch);
      }
      const page = layout.pages[0];
      if (!page) return;
      // "Vídeo" virtual 1080 x H, recortado para caber no cartão (cover).
      const k = Math.max(cw / VW, ch / VH);
      ctx.translate((cw - VW * k) / 2, (ch - VH * k) / 2);
      ctx.scale(k, k);
      drawPage(ctx, page, layout, st, t, VW, VH, { pixelScale: k });
    };

    (async () => {
      await ensureStyleFonts(style);
      img = background ? await loadImage(background).catch(() => null) : null;
      if (!alive) return;
      layout = layoutCaptions(ws, st, VW, VH);
      const page = layout.pages[0];
      if (!page) return;
      const still = Math.min(page.end - 0.01, ws[Math.min(1, ws.length - 1)].start + 0.3);
      // Parado: mostra o bloco completo (com a 2.ª palavra ativa).
      const full = Math.max(still, page.lines.flat().slice(-1)[0].word.start + 0.4);
      if (hover && hoverPlay) {
        const loopLen = page.end - page.start + 0.9;
        const t0 = performance.now();
        const tick = () => {
          const t = page.start + (((performance.now() - t0) / 1000) % loopLen);
          frame(Math.min(t, page.end - 0.001));
          raf = requestAnimationFrame(tick);
        };
        tick();
      } else {
        frame(style.wordAnimation === 'none' ? still : Math.min(full, page.end - 0.01));
      }
    })();

    const ro = new ResizeObserver(() => {
      if (!hover && layout) {
        const page = layout.pages[0];
        if (page) frame(Math.min(page.end - 0.01, page.lines.flat().slice(-1)[0].word.start + 0.4));
      }
    });
    ro.observe(canvas);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [style, background, words, videoAspect, hover, hoverPlay]);

  return <canvas ref={ref} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} />;
});
