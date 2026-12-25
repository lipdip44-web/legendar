import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LayoutResult } from '../lib/captions/layout';
import { Clips, Filmstrip, useFilmstrip } from './Timeline';

interface Props {
  file: Blob;
  duration: number;
  aspect: number;
  layout: LayoutResult;
  time: number;
  playing: boolean;
  /** Índice do bloco selecionado (-1 = nenhum). */
  selected: number;
  hidden: boolean;
  getTime: () => number;
  onGrab: () => void;
  onScrub: (t: number) => void;
  onSelect: (i: number) => void;
}

const MIN = 8;
const MAX = 360;

/**
 * Linha do tempo para dedos: a agulha fica parada ao centro e o vídeo desliza por baixo.
 * Deslizar procura no vídeo, tocar num bloco seleciona-o, beliscar faz zoom.
 */
export function TouchTimeline({ file, duration, aspect, layout, time, playing, selected, hidden, getTime, onGrab, onScrub, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const d = Math.max(0.1, duration);
  // Zoom inicial: ~5 s à vista (legendas legíveis); vídeos muito curtos enchem o ecrã.
  const [pps, setPps] = useState(() => Math.min(MAX, Math.max(72, (window.innerWidth * 0.8) / d)));
  const user = useRef(false); // o scroll atual é do dedo (inclui o balanço depois de largar)
  const fingers = useRef(0);
  const zoom = useRef<{ dist: number; pps: number } | null>(null);
  const idle = useRef(0);
  const cb = useRef({ getTime, onGrab, onScrub, pps });
  cb.current = { getTime, onGrab, onScrub, pps };
  const thumbs = useFilmstrip(file, duration, aspect);

  const sync = useCallback(() => {
    if (el.current) el.current.scrollLeft = cb.current.getTime() * cb.current.pps;
  }, []);
  const release = useCallback(() => {
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(() => {
      if (!fingers.current) user.current = false;
    }, 180);
  }, []);
  const grab = useCallback(() => {
    user.current = true;
    cb.current.onGrab();
  }, []);

  useLayoutEffect(() => {
    const e = el.current!;
    const ro = new ResizeObserver(() => setWidth(e.clientWidth));
    ro.observe(e);
    setWidth(e.clientWidth);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!user.current || zoom.current) sync();
  }, [time, pps, width, hidden, sync]);
  // Durante a reprodução, a pista desliza a cada fotograma do ecrã (e não aos saltos).
  useEffect(() => {
    if (!playing || hidden) return;
    let raf = requestAnimationFrame(function loop() {
      if (!user.current) sync();
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, hidden, sync]);

  useEffect(() => {
    const e = el.current!;
    const dist = (t: TouchList) => Math.max(20, Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY));
    const start = (ev: TouchEvent) => {
      fingers.current = ev.touches.length;
      window.clearTimeout(idle.current);
      grab();
      zoom.current = ev.touches.length === 2 ? { dist: dist(ev.touches), pps: cb.current.pps } : null;
    };
    const move = (ev: TouchEvent) => {
      if (!zoom.current || ev.touches.length < 2) return;
      ev.preventDefault();
      setPps(clamp((zoom.current.pps * dist(ev.touches)) / zoom.current.dist, MIN, MAX));
    };
    const end = (ev: TouchEvent) => {
      fingers.current = ev.touches.length;
      if (!ev.touches.length) {
        if (zoom.current) window.setTimeout(() => (zoom.current = null), 120);
        release();
      }
    };
    // Janela estreita no PC ou tablet com trackpad: a roda desliza, com Ctrl faz zoom.
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      if (ev.ctrlKey || ev.metaKey) {
        zoom.current = { dist: 1, pps: 1 };
        setPps((p) => clamp(p * Math.exp(-ev.deltaY / 200), MIN, MAX));
        window.setTimeout(() => (zoom.current = null), 120);
        return;
      }
      grab();
      e.scrollLeft += Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
      release();
    };
    e.addEventListener('touchstart', start, { passive: true });
    e.addEventListener('touchmove', move, { passive: false });
    e.addEventListener('touchend', end);
    e.addEventListener('touchcancel', end);
    e.addEventListener('wheel', wheel, { passive: false });
    return () => {
      e.removeEventListener('touchstart', start);
      e.removeEventListener('touchmove', move);
      e.removeEventListener('touchend', end);
      e.removeEventListener('touchcancel', end);
      e.removeEventListener('wheel', wheel);
      window.clearTimeout(idle.current);
    };
  }, [grab, release]);

  const ticks = useMemo(() => {
    const major = [0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 64) ?? 60;
    return Array.from({ length: Math.floor(d / major) + 1 }, (_, i) => i * major);
  }, [d, pps]);

  const pick = useCallback(
    (i: number) => {
      user.current = false;
      onSelect(i);
    },
    [onSelect],
  );
  const active = layout.pages.findIndex((p) => time >= p.start && time < p.end);

  return (
    <div className="ttl" hidden={hidden}>
      <div
        className="ttl-scroll"
        ref={el}
        onScroll={() => {
          if (!user.current || zoom.current) return;
          cb.current.onScrub(clamp(el.current!.scrollLeft / cb.current.pps, 0, d));
          release();
        }}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest('.tl-clip')) return;
          onSelect(-1);
        }}
      >
        <div className="ttl-content" style={{ width: d * pps + width, paddingLeft: width / 2 }}>
          <div className="ttl-ruler">
            {ticks.map((t) => (
              <span key={t} style={{ left: t * pps }}>
                {`${Math.floor(t / 60)}:${(t % 60).toFixed(ticks[1] < 1 ? 1 : 0).padStart(ticks[1] < 1 ? 4 : 2, '0')}`}
              </span>
            ))}
          </div>
          <div className="tl-track">
            <Clips pages={layout.pages} pps={pps} active={active} selected={selected} onPick={pick} />
          </div>
          <div className="tl-track video" style={{ width: d * pps }}>
            <Filmstrip thumbs={thumbs} duration={d} pps={pps} />
          </div>
        </div>
      </div>
      <span className="ttl-head" aria-hidden="true" />
    </div>
  );
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
