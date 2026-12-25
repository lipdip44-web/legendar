import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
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
  /** Procura contínua (deslizar a linha do tempo): só pede o fotograma seguinte quando o anterior chegou. */
  scrub: (t: number) => void;
  /** Toca de a até b e para. */
  playRange: (a: number, b: number) => void;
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
  /** Beliscar com dois dedos: tamanho novo da letra. */
  onScale?: (fontSize: number) => void;
  /** Toque (ou duplo clique, com openOn='double') na legenda. */
  onOpenCaption?: (page: CaptionPage) => void;
  openOn?: 'tap' | 'double';
  /** Contorno à volta da legenda (bloco selecionado). */
  outlined?: boolean;
  /** Botões do lado direito da barra de reprodução. */
  extra?: ReactNode;
  /** Mostrar os botões de encaixe e guias. */
  aids?: boolean;
  /** Onde começar (ao rodar o ecrã, a pré-visualização é recriada). */
  startAt?: number;
}

const SNAP = 0.018;
/** Zonas onde a interface do Reels/TikTok tapa o vídeo. */
const SAFE_TOP = 0.11;
const SAFE_BOTTOM = 0.2;

export const VideoPreview = forwardRef<PlayerHandle, Props>(function VideoPreview({ src, meta, layout, style, onTime, onPlaying, onMove, onScale, onOpenCaption, openOn = 'double', outlined, extra, aids = true, startAt = 0 }, ref) {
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
    fingers: new Map<number, { x: number; y: number }>(),
    pinch: null as null | { dist: number; size: number },
    press: null as null | { x: number; y: number },
  });
  const [badge, setBadge] = useState<string | null>(null);
  const pending = useRef<number | null>(null);
  const stopAt = useRef<number | null>(null);
  const latest = useRef({ layout, style, meta, snap, guides, outlined });
  latest.current = { layout, style, meta, snap, guides, outlined };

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
      drawPage(ctx, vis.page, layout, style, vis.t, W, H, { pixelScale: g.k, outline: dragging || ui.current.hover || !!latest.current.outlined });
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
      if (stopAt.current !== null && !v.paused && v.currentTime >= stopAt.current) {
        stopAt.current = null;
        v.pause();
      }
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
    const onSeeked = () => {
      if (pending.current !== null) {
        v.currentTime = pending.current;
        pending.current = null;
      }
      tick(true);
    };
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
  useEffect(() => paint(), [layout, style, fontTick, guides, outlined, paint]);
  useEffect(() => {
    const ro = new ResizeObserver(() => paint());
    if (canvas.current) ro.observe(canvas.current);
    return () => ro.disconnect();
  }, [paint]);

  useImperativeHandle(
    ref,
    () => ({
      seek: (t) => {
        pending.current = null;
        stopAt.current = null;
        if (video.current) video.current.currentTime = Math.max(0, Math.min(t, meta.duration));
      },
      scrub: (t) => {
        const v = video.current;
        if (!v) return;
        const to = Math.max(0, Math.min(t, meta.duration));
        if (v.seeking) pending.current = to;
        else v.currentTime = to;
      },
      playRange: (a, b) => {
        const v = video.current;
        if (!v) return;
        pending.current = null;
        v.currentTime = Math.max(0, a);
        stopAt.current = Math.min(b, meta.duration);
        v.play().catch(() => undefined);
      },
      play: () => void video.current?.play().catch(() => undefined),
      pause: () => video.current?.pause(),
      toggle: () => {
        const v = video.current;
        if (!v) return;
        stopAt.current = null;
        if (v.paused) v.play().catch(() => undefined);
        else v.pause();
      },
      currentTime: () => pending.current ?? video.current?.currentTime ?? 0,
    }),
    [meta.duration],
  );

  // ---------- Arrastar a legenda ----------
  const toVideo = (e: { clientX: number; clientY: number }) => {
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
    // Num ecrã pequeno a legenda é minúscula: a zona de toque tem sempre uma folga confortável.
    const g = geometry();
    const pad = Math.max(layout.fontPx * 0.5, (14 * g.dpr) / g.k);
    if (p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad) return r;
    return null;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const u = ui.current;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary) u.fingers.clear(); // recomeça sempre limpo (um toque perdido não fica "colado")
    u.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    if (u.fingers.size > 1) {
      // Dois dedos: aumentar/diminuir a legenda.
      u.press = null;
      u.drag = null;
      u.snapX = u.snapY = false;
      setDragInfo(null);
      if (onScale && u.fingers.size === 2) {
        video.current?.pause();
        u.pinch = { dist: spread(u.fingers), size: latest.current.style.fontSize };
      }
      return;
    }
    u.pinch = null;
    const p = toVideo(e);
    const r = onMove ? hitTest(p) : null;
    if (r) {
      video.current?.pause();
      const st = latest.current.style;
      u.drag = { dx: p.x - r.cx, dy: p.y - r.cy, moved: false, startX: e.clientX, startY: e.clientY, px: p.x, py: p.y, sx: st.positionX, sy: st.positionY };
      setCursor('dragging');
      paint();
    } else {
      u.drag = null;
      u.hover = false;
      u.press = { x: e.clientX, y: e.clientY };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const p = toVideo(e);
    const { fingers, pinch, drag: d } = ui.current;
    const { meta, snap } = latest.current;
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && fingers.size > 1) {
      const size = Math.min(0.11, Math.max(0.02, (pinch.size * spread(fingers)) / pinch.dist));
      setBadge(`Tamanho ${(size * 100).toFixed(1)}`);
      onScale?.(round(size));
      return;
    }
    if (!d) {
      if (e.pointerType === 'touch') return;
      const over = !!onMove && !!hitTest(p);
      if (over !== ui.current.hover) {
        ui.current.hover = over;
        setCursor(over ? 'can-drag' : '');
        paint();
      }
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < (e.pointerType === 'touch' ? 7 : 3)) return;
    d.moved = true;
    // Desloca a posição guardada (funciona com âncora no centro, no topo ou na base).
    let nx = d.sx + (p.x - d.px) / meta.width;
    let ny = d.sy + (p.y - d.py) / meta.height;
    const centred = (latest.current.style.anchorY ?? 'center') === 'center';
    const was = ui.current.snapX || ui.current.snapY;
    ui.current.snapX = snap && Math.abs(nx - 0.5) < SNAP;
    ui.current.snapY = snap && centred && Math.abs(ny - 0.5) < SNAP * 0.8;
    if (!was && (ui.current.snapX || ui.current.snapY) && e.pointerType === 'touch') navigator.vibrate?.(8);
    if (ui.current.snapX) nx = 0.5;
    if (ui.current.snapY) ny = 0.5;
    nx = Math.min(0.95, Math.max(0.05, nx));
    ny = Math.min(0.96, Math.max(0.04, ny));
    ui.current.last = { x: nx, y: ny };
    setDragInfo({ x: nx, y: ny, cx: ui.current.snapX, cy: ui.current.snapY });
    onMove?.({ positionX: round(nx), positionY: round(ny) }, false);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const u = ui.current;
    u.fingers.delete(e.pointerId);
    if (u.pinch) {
      if (!u.fingers.size) {
        u.pinch = null;
        setBadge(null);
      }
      return;
    }
    const press = u.press;
    u.press = null;
    if (press && e.type === 'pointerup' && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 12) toggle();
    const d = u.drag;
    if (d) {
      u.drag = null;
      u.snapX = u.snapY = false;
      setCursor(u.hover ? 'can-drag' : '');
      const last = u.last;
      if (d.moved && last) onMove?.({ positionX: round(last.x), positionY: round(last.y) }, true);
      else if (!d.moved && openOn === 'tap' && e.type === 'pointerup') openCaption();
      u.last = null;
      setDragInfo(null);
      paint();
    }
  };
  const openCaption = () => {
    const vis = visiblePage();
    if (vis) onOpenCaption?.(vis.page);
  };

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    stopAt.current = null;
    if (v.paused) v.play().catch(() => undefined);
    else v.pause();
  };

  return (
    <>
      <div className="stage">
        <div className="player" style={{ ['--ar' as string]: `${meta.width} / ${meta.height}` }}>
          <video
            ref={video}
            src={src}
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              // 0,001 s: no iPhone, sem isto, o vídeo fica preto até se carregar em reproduzir.
              e.currentTarget.currentTime = startAt || 0.001;
            }}
          />
          <canvas ref={canvas} />
          <div
            ref={hit}
            className={`hit ${cursor}`}
            role="presentation"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onDoubleClick={(e) => {
              if (openOn === 'double' && hitTest(toVideo(e))) openCaption();
            }}
            onPointerLeave={() => {
              if (!ui.current.drag && ui.current.hover) {
                ui.current.hover = false;
                setCursor('');
                paint();
              }
            }}
          />
          {badge && <span className="pos-badge">{badge}</span>}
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
          {extra}
          {aids && (
            <>
          <button className={`btn btn-sm icon-btn btn-ghost${snap ? ' on' : ''}`} title="Encaixar no centro" aria-label="Encaixar no centro" aria-pressed={snap} onClick={() => setSnap(!snap)}>
            <IconMagnet size={15} />
          </button>
          <button className={`btn btn-sm icon-btn btn-ghost${guides ? ' on' : ''}`} title="Mostrar guias e zonas seguras ao arrastar" aria-label="Guias e zonas seguras" aria-pressed={guides} onClick={() => setGuides(!guides)}>
            <IconCenter size={15} />
          </button>
            </>
          )}
        </span>
      </div>
    </>
  );
});

const spread = (f: Map<number, { x: number; y: number }>) => {
  const [a, b] = [...f.values()];
  return Math.max(20, Math.hypot(a.x - b.x, a.y - b.y));
};
const round = (v: number) => Math.round(v * 1000) / 1000;
