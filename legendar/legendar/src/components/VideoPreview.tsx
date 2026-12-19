import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { CaptionStyle, VideoMeta } from '../lib/types';
import type { LayoutResult } from '../lib/captions/layout';
import { drawCaptions, invalidateFontMetrics } from '../lib/captions/render';
import { ensureFont } from '../lib/captions/fonts';
import { IconPause, IconPlay } from './icons';
import { formatTime } from './ui';

export interface PlayerHandle {
  seek: (t: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
}

interface Props {
  src: string;
  meta: VideoMeta;
  layout: LayoutResult;
  style: CaptionStyle;
  onTime?: (t: number) => void;
}

export const VideoPreview = forwardRef<PlayerHandle, Props>(function VideoPreview({ src, meta, layout, style, onTime }, ref) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [fontReady, setFontReady] = useState(0);
  const raf = useRef(0);
  const latest = useRef({ layout, style, meta });
  latest.current = { layout, style, meta };

  const paint = useCallback(() => {
    const v = video.current;
    const c = canvas.current;
    if (!v || !c) return;
    const { layout, style, meta } = latest.current;
    const rect = c.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(1, Math.round(rect.width * dpr));
    const ch = Math.max(1, Math.round(rect.height * dpr));
    if (c.width !== cw || c.height !== ch) {
      c.width = cw;
      c.height = ch;
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    // O vídeo usa object-fit: contain dentro do leitor.
    const k = Math.min(cw / meta.width, ch / meta.height);
    const ox = (cw - meta.width * k) / 2;
    const oy = (ch - meta.height * k) / 2;
    ctx.setTransform(k, 0, 0, k, ox, oy);
    drawCaptions(ctx, layout, style, v.currentTime, meta.width, meta.height, { pixelScale: k });
  }, []);

  // Ciclo de desenho enquanto o vídeo toca.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      paint();
      setTime(v.currentTime);
      onTime?.(v.currentTime);
    };
    const loop = () => {
      tick();
      if (alive && !v.paused) raf.current = requestAnimationFrame(loop);
    };
    const onPlay = () => {
      setPlaying(true);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(loop);
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(raf.current);
      tick();
    };
    const onSeek = () => {
      if (v.paused) tick();
    };
    v.addEventListener('play', onPlay);
    v.addEventListener('pause', onPause);
    v.addEventListener('seeked', onSeek);
    v.addEventListener('timeupdate', onSeek);
    v.addEventListener('loadeddata', onSeek);
    return () => {
      alive = false;
      cancelAnimationFrame(raf.current);
      v.removeEventListener('play', onPlay);
      v.removeEventListener('pause', onPause);
      v.removeEventListener('seeked', onSeek);
      v.removeEventListener('timeupdate', onSeek);
      v.removeEventListener('loadeddata', onSeek);
    };
  }, [paint, onTime]);

  // Redesenha quando muda o estilo/texto ou a fonte acaba de carregar.
  useEffect(() => {
    let alive = true;
    ensureFont(style.fontFamily, style.fontWeight).then(() => {
      if (!alive) return;
      invalidateFontMetrics();
      setFontReady((n) => n + 1);
    });
    return () => {
      alive = false;
    };
  }, [style.fontFamily, style.fontWeight]);
  useEffect(() => paint(), [layout, style, fontReady, paint]);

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
    }),
    [meta.duration],
  );

  return (
    <>
      <div className="player" style={{ ['--ar' as string]: `${meta.width} / ${meta.height}` }}>
        <video ref={video} src={src} playsInline preload="auto" />
        <canvas ref={canvas} />
        <button
          className="tap"
          aria-label={playing ? 'Pausar' : 'Reproduzir'}
          onClick={() => {
            const v = video.current;
            if (!v) return;
            if (v.paused) void v.play();
            else v.pause();
          }}
        />
        <span className="big-play" style={{ opacity: playing ? 0 : 1 }}>
          <IconPlay size={26} />
        </span>
      </div>
      <Transport
        time={time}
        duration={meta.duration}
        playing={playing}
        layout={layout}
        onToggle={() => {
          const v = video.current;
          if (!v) return;
          if (v.paused) void v.play();
          else v.pause();
        }}
        onSeek={(t) => {
          if (video.current) video.current.currentTime = t;
        }}
      />
    </>
  );
});

function Transport({
  time,
  duration,
  playing,
  layout,
  onToggle,
  onSeek,
}: {
  time: number;
  duration: number;
  playing: boolean;
  layout: LayoutResult;
  onToggle: () => void;
  onSeek: (t: number) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const seekFromEvent = (e: React.PointerEvent) => {
    const r = bar.current!.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration);
  };
  const d = Math.max(0.001, duration);
  return (
    <div className="transport">
      <button className="btn icon-btn" onClick={onToggle} aria-label={playing ? 'Pausar' : 'Reproduzir'}>
        {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
      </button>
      <div
        className="timeline"
        ref={bar}
        role="slider"
        aria-label="Posição no vídeo"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(time)}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') onSeek(Math.min(duration, time + 1));
          if (e.key === 'ArrowLeft') onSeek(Math.max(0, time - 1));
        }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          seekFromEvent(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && seekFromEvent(e)}
      >
        {layout.pages.map((p, i) => (
          <span
            key={i}
            className={`seg${time >= p.start && time < p.end ? ' on' : ''}`}
            style={{ left: `${(p.start / d) * 100}%`, width: `max(2px, calc(${((p.end - p.start) / d) * 100}% - 1px))` }}
          />
        ))}
        <span className="head" style={{ left: `${(time / d) * 100}%` }} />
      </div>
      <span className="time">
        {formatTime(time)} / {formatTime(duration)}
      </span>
    </div>
  );
}
