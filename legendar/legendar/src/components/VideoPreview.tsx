import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CaptionPage, CaptionStyle, VideoMeta } from '../lib/types';
import { blockRect, nearestPage, pageAt, type LayoutResult } from '../lib/captions/layout';
import { drawPage } from '../lib/captions/render';
import { ensureStyleFonts } from '../lib/captions/fonts';
import { IconCenter, IconMagnet, IconPause, IconPlay } from './icons';
import { formatTime } from './ui';

export interface PlayerHandle {
  seek: (t: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  currentTime: () => number;
}

interface Props {
  src: string;
  meta: VideoMeta;
  layout: LayoutResult;
  style: CaptionStyle;
  onTime?: (t: number) => void;
  onPlaying?: (p: boolean) => void;
  /** Chamado enquanto se arrasta a legenda (posição normalizada 0..1). */
  onMove?: (pos: { positionX: number; positionY: number }, done: boolean) => void;
}

const SNAP = 0.018;
/** Zonas onde a interface do Reels/TikTok tapa o vídeo. */
const SAFE_TOP = 0.11;
const SAFE_BOTTOM = 0.2;

export const VideoPreview = forwardRef<PlayerHandle, Props>(function VideoPreview({ src, meta, layout, style, onTime, onPlaying, onMove }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const hit = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [fontTick, setFontTick] = useState(0);
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState(true);
  const [dragInfo, setDragInfo] = useState<{ x: number; y: number; cx: boolean; cy: boolean } | null>(null);
  const [cursor, setCursor] = useState<'' | 'can-drag' | 'dragging'>('');
  const raf = useRef(0);
  const ui = useRef({
    hover: false,
    drag: null as null | { dx: number; dy: number; moved: boolean; startX: number; startY: number; px: number; py: number; sx: number; sy: number },
    snapX: false,
    snapY: false,
    last: null as null | { x: number; y: number },
  });
  const latest = useRef({ layout, style, meta, snap, guides });
  latest.current = { layout, style, meta, snap, guides };

  /** Bloco visível agora (ou, em pausa, o mais próximo — para se poder posicionar). */
  const visiblePage = useCallback((): { page: CaptionPage; ghost: boolean; t: number } | null => {
    const v = video.current;
    if (!v) return null;
    const { layout } = latest.current;
    const t = v.currentTime;
    const p = pageAt(layout.pages, t);
    if (p) return { page: p, ghost: false, t };
    if (!v.paused && !ui.current.drag) return null;
    const n = nearestPage(layout.pages, t);
    return n ? { page: n, ghost: true, t: n.end - 0.001 } : null;
  }, []);

  const geometry = useCallback(() => {
    const c = canvas.current!;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    const { meta } = latest.current;
    const k = Math.min(cw / meta.width, ch / meta.height);
    return { rect, dpr, cw, ch, k, ox: (cw - meta.width * k) / 2, oy: (ch - meta.height * k) / 2 };
  }, []);

  const paint = useCallback(() => {
    const c = canvas.current;
    if (!c || !video.current) return;
    const { layout, style, meta, guides } = latest.current;
    const g = geometry();
    if (c.width !== g.cw || c.height !== g.ch) {
      c.width = g.cw;
      c.height = g.ch;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, g.cw, g.ch);
    ctx.setTransform(g.k, 0, 0, g.k, g.ox, g.oy);
    const W = meta.width;
    const H = meta.height;
    const dragging = !!ui.current.drag;

    if (dragging && guides) {
      // Zonas seguras (onde a interface das redes sociais tapa o vídeo).
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(0, 0, W, H * SAFE_TOP);
      ctx.fillRect(0, H * (1 - SAFE_BOTTOM), W, H * SAFE_BOTTOM);
      ctx.lineWidth = 1 / g.k;
      ctx.setLineDash([8 / g.k, 6 / g.k]);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(0, H * SAFE_TOP);
      ctx.lineTo(W, H * SAFE_TOP);
      ctx.moveTo(0, H * (1 - SAFE_BOTTOM));
      ctx.lineTo(W, H * (1 - SAFE_BOTTOM));
      ctx.stroke();
      ctx.setLineDash([]);
      // Linhas de centro: ficam azuis quando a legenda encaixa no centro.
      ctx.lineWidth = 1.5 / g.k;
      ctx.strokeStyle = ui.current.snapX ? 'rgba(56,214,255,1)' : 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(W / 2, 0);
      ctx.lineTo(W / 2, H);
      ctx.stroke();
      ctx.strokeStyle = ui.current.snapY ? 'rgba(56,214,255,1)' : 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.moveTo(0, H / 2);
      ctx.lineTo(W, H / 2);
      ctx.stroke();
    }

    const vis = visiblePage();
    if (vis) {
      ctx.save();
      if (vis.ghost) ctx.globalAlpha = 0.55;
      drawPage(ctx, vis.page, layout, style, vis.t, W, H, { pixelScale: g.k, outline: dragging || ui.current.hover });
      ctx.restore();
    }
  }, [geometry, visiblePage]);

  // Ciclo de desenho enquanto o vídeo toca.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let alive = true;
    let lastUi = 0;
    // O canvas é pintado a cada frame; o resto da interface (tempo, timeline, transcrição)
    // só é atualizado ~10×/s durante a reprodução — muito mais leve em PCs fracos.
    const tick = (force = false) => {
      if (!alive) return;
      paint();
      const now = performance.now();
      if (force || v.paused || now - lastUi > 90) {
        lastUi = now;
        setTime(v.currentTime);
        onTime?.(v.currentTime);
      }
    };
    const loop = () => {
      tick();
      if (alive && !v.paused) raf.current = requestAnimationFrame(loop);
    };
    const onPlay = () => {
      setPlaying(true);
      onPlaying?.(true);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(loop);
    };
    const onPause = () => {
      setPlaying(false);
      onPlaying?.(false);
      cancelAnimationFrame(raf.current);
      tick();
    };
    const onSeek = () => {
      if (v.paused) tick();
    };
    const onSeeked = () => tick(true);
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeeked);
    v.addEventListener('timeupdate', onSeek);
    v.addEventListener('loadeddata', onSeek);
    return () => {
      alive = false;
      cancelAnimationFrame(raf.current);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', onSeeked);
      v.removeEventListener('timeupdate', onSeek);
      v.removeEventListener('loadeddata', onSeek);
    };
  }, [paint, onTime, onPlaying]);

  useEffect(() => {
    let alive = true;
    ensureStyleFonts(style).then(() => alive && setFontTick((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [style]);
  useEffect(() => paint(), [layout, style, fontTick, guides, paint]);
  useEffect(() => {
    const ro = new ResizeObserver(() => paint());
    if (canvas.current) ro.observe(canvas.current);
    return () => ro.disconnect();
  }, [paint]);

  useImperativeHandle(
    ref,
    () => ({
      seek: (t) => {
        if (video.current) video.current.currentTime = Math.max(0, Math.min(t, meta.duration));
      },
      play: () => void video.current?.play(),
      pause: () => video.current?.pause(),
      toggle: () => {
        const v = video.current;
        if (!v) return;
        if (v.paused) void v.play();
        else v.pause();
      },
      currentTime: () => video.current?.currentTime ?? 0,
    }),
    [meta.duration],
  );

  // ---------- Arrastar a legenda ----------
  const toVideo = (e: React.PointerEvent) => {
    const g = geometry();
    const px = (e.clientX - g.rect.left) * g.dpr;
    const py = (e.clientY - g.rect.top) * g.dpr;
    return { x: (px - g.ox) / g.k, y: (py - g.oy) / g.k };
  };
  const hitTest = (p: { x: number; y: number }) => {
    const vis = visiblePage();
    if (!vis) return null;
    const { style, meta, layout } = latest.current;
    const r = blockRect(vis.page, style, meta.width, meta.height);
    const pad = layout.fontPx * 0.5;
    if (p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad) return r;
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const p = toVideo(e);
    const r = onMove ? hitTest(p) : null;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    if (r) {
      video.current?.pause();
      const st = latest.current.style;
      ui.current.drag = { dx: p.x - r.cx, dy: p.y - r.cy, moved: false, startX: e.clientX, startY: e.clientY, px: p.x, py: p.y, sx: st.positionX, sy: st.positionY };
      setCursor('dragging');
      paint();
    } else {
      ui.current.drag = null;
      ui.current.hover = false;
      const v = video.current;
      if (v) {
        if (v.paused) void v.play();
        else v.pause();
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toVideo(e);
    const d = ui.current.drag;
    const { meta, snap } = latest.current;
    if (!d) {
      const over = !!onMove && !!hitTest(p);
      if (over !== ui.current.hover) {
        ui.current.hover = over;
        setCursor(over ? 'can-drag' : '');
        paint();
      }
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 3) return;
    d.moved = true;
    // Desloca a posição guardada (funciona com âncora no centro, no topo ou na base).
    let nx = d.sx + (p.x - d.px) / meta.width;
    let ny = d.sy + (p.y - d.py) / meta.height;
    const centred = (latest.current.style.anchorY ?? 'center') === 'center';
    ui.current.snapX = snap && Math.abs(nx - 0.5) < SNAP;
    ui.current.snapY = snap && centred && Math.abs(ny - 0.5) < SNAP * 0.8;
    if (ui.current.snapX) nx = 0.5;
    if (ui.current.snapY) ny = 0.5;
    nx = Math.min(0.95, Math.max(0.05, nx));
    ny = Math.min(0.96, Math.max(0.04, ny));
    ui.current.last = { x: nx, y: ny };
    setDragInfo({ x: nx, y: ny, cx: ui.current.snapX, cy: ui.current.snapY });
    onMove?.({ positionX: round(nx), positionY: round(ny) }, false);
  };

  const onPointerUp = () => {
    const d = ui.current.drag;
    if (d) {
      ui.current.drag = null;
      ui.current.snapX = ui.current.snapY = false;
      setCursor(ui.current.hover ? 'can-drag' : '');
      const last = ui.current.last;
      if (d.moved && last) onMove?.({ positionX: round(last.x), positionY: round(last.y) }, true);
      ui.current.last = null;
      setDragInfo(null);
      paint();
    }
  };

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };

  return (
    <>
      <div className="stage">
        <div className="player" style={{ ['--ar' as string]: `${meta.width} / ${meta.height}` }}>
          <video ref={video} src={src} playsInline preload="auto" />
          <canvas ref={canvas} />
          <div
            ref={hit}
            className={`hit ${cursor}`}
            role="presentation"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={() => {
              if (!ui.current.drag && ui.current.hover) {
                ui.current.hover = false;
                setCursor('');
                paint();
              }
            }}
          />
          {dragInfo && (
            <span className="pos-badge">
              {dragInfo.cx && dragInfo.cy ? 'Centro' : dragInfo.cx ? 'Centrado na horizontal' : dragInfo.cy ? 'Centrado na vertical' : `X ${Math.round(dragInfo.x * 100)}% · Y ${Math.round(dragInfo.y * 100)}%`}
            </span>
          )}
        </div>
      </div>
      <div className="player-foot">
        <span className="tc">
          <b>{formatTime(time, true)}</b> / {formatTime(meta.duration, true)}
        </span>
        <button className="play-btn" onClick={toggle} aria-label={playing ? 'Pausar' : 'Reproduzir'}>
          {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
        </button>
        <span className="right">
          <button className={`btn btn-sm icon-btn btn-ghost${snap ? ' on' : ''}`} title="Encaixar no centro" aria-pressed={snap} onClick={() => setSnap(!snap)}>
            <IconMagnet size={15} />
          </button>
          <button className={`btn btn-sm icon-btn btn-ghost${guides ? ' on' : ''}`} title="Mostrar guias e zonas seguras ao arrastar" aria-pressed={guides} onClick={() => setGuides(!guides)}>
            <IconCenter size={15} />
          </button>
        </span>
      </div>
    </>
  );
});

const round = (v: number) => Math.round(v * 1000) / 1000;
