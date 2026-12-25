import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CanvasSink } from 'mediabunny';
import type { CaptionPage } from '../lib/types';
import type { LayoutResult } from '../lib/captions/layout';
import { openInput } from '../lib/media/probe';
import { IconZoomIn, IconZoomOut } from './icons';

interface Props {
  file: Blob;
  duration: number;
  aspect: number;
  layout: LayoutResult;
  time: number;
  playing: boolean;
  /** Tempo exato do vídeo (para a agulha andar sem saltos). */
  getTime: () => number;
  onSeek: (t: number) => void;
  /** Duplo clique num bloco: corrigir o texto. */
  onOpen?: (i: number) => void;
  toolbar: ReactNode;
}

const THUMB_H = 52;

type Thumb = { t: number; url: string };

/** Blocos de legenda. Em memo: durante a reprodução só muda quando o bloco ativo muda. */
export const Clips = memo(function Clips({ pages, pps, active, selected = -1, onPick, onOpen }: { pages: CaptionPage[]; pps: number; active: number; selected?: number; onPick: (i: number) => void; onOpen?: (i: number) => void }) {
  return (
    <>
      {pages.map((p, i) => {
        const text = p.lines.flat().map((w) => w.word.text).join(' ');
        return (
          <button
            key={i}
            className={`tl-clip${i === active ? ' on' : ''}${i === selected ? ' sel' : ''}`}
            style={{ left: p.start * pps, width: Math.max(4, (p.end - p.start) * pps - 2) }}
            title={text}
            onClick={() => onPick(i)}
            onDoubleClick={onOpen && (() => onOpen(i))}
          >
            <span>{text}</span>
          </button>
        );
      })}
    </>
  );
});

/** Fita do vídeo: cada miniatura repete-se à largura certa (antes ficava esticada com zoom). */
export const Filmstrip = memo(function Filmstrip({ thumbs, duration, pps }: { thumbs: Thumb[]; duration: number; pps: number }) {
  return (
    <div className="tl-strip">
      {thumbs.map((th, i) => (
        <i key={th.t} style={{ left: th.t * pps, width: ((thumbs[i + 1]?.t ?? duration) - th.t) * pps + 1, backgroundImage: `url(${th.url})` }} />
      ))}
    </div>
  );
});

/** Miniaturas do vídeo para a pista da timeline (geradas uma vez). */
export function useFilmstrip(file: Blob, duration: number, aspect: number) {
  const [thumbs, setThumbs] = useState<Thumb[]>([]);
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    (async () => {
      // Espera o navegador ficar livre (a página e o vídeo primeiro, as miniaturas depois).
      await new Promise<void>((r) => ('requestIdleCallback' in window ? requestIdleCallback(() => r(), { timeout: 1500 }) : setTimeout(r, 400)));
      if (!alive) return;
      const input = openInput(file);
      try {
        const track = await input.getPrimaryVideoTrack();
        if (!track) return;
        const first = await track.getFirstTimestamp();
        const count = Math.min(32, Math.max(8, Math.ceil(duration / 2.5)));
        const times = Array.from({ length: count }, (_, i) => first + (duration * i) / count);
        const w = Math.round(THUMB_H * aspect * Math.min(2, window.devicePixelRatio || 1));
        const sink = new CanvasSink(track, { width: w, poolSize: 0 });
        const out: Thumb[] = [];
        let i = 0;
        for await (const c of sink.canvasesAtTimestamps(times)) {
          if (!alive) return;
          if (c) {
            const cv = c.canvas as HTMLCanvasElement | OffscreenCanvas;
            const blob = cv instanceof OffscreenCanvas ? await cv.convertToBlob({ type: 'image/jpeg', quality: 0.6 }) : await new Promise<Blob>((r) => (cv as HTMLCanvasElement).toBlob((b) => r(b!), 'image/jpeg', 0.6));
            const url = URL.createObjectURL(blob);
            urls.push(url);
            out.push({ t: times[i] - first, url });
            if (out.length % 8 === 0) setThumbs([...out]);
          }
          i++;
        }
        if (alive) setThumbs(out);
      } catch (e) {
        console.warn('Miniaturas da timeline falharam', e);
      } finally {
        input.dispose();
      }
    })();
    return () => {
      alive = false;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [file, duration, aspect]);
  return thumbs;
}

export function Timeline({ file, duration, aspect, layout, time, playing, getTime, onSeek, onOpen, toolbar }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const thumbs = useFilmstrip(file, duration, aspect);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const d = Math.max(0.1, duration);
  const pps = ((width - 40) / d) * zoom; // píxeis por segundo
  const total = d * pps + 40;

  const head = useRef<HTMLSpanElement>(null);
  const live = useRef({ getTime, pps });
  live.current = { getTime, pps };
  // Reprodução: a agulha anda a cada fotograma e a pista acompanha-a.
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function loop() {
      const el = scroller.current;
      const x = 12 + live.current.getTime() * live.current.pps;
      if (head.current) head.current.style.left = `${x}px`;
      if (el && (x < el.scrollLeft + 12 || x > el.scrollLeft + el.clientWidth - 60)) el.scrollLeft = x - el.clientWidth * 0.3;
      raf = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  // Roda do rato: desliza a pista; com Ctrl (ou beliscar no trackpad) faz zoom à volta do cursor.
  const anchor = useRef<{ t: number; x: number } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const x = e.clientX - el.getBoundingClientRect().left;
        anchor.current = { t: (x + el.scrollLeft - 12) / live.current.pps, x };
        setZoom((z) => Math.min(12, Math.max(1, z * Math.exp(-e.deltaY / 250))));
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && el.scrollWidth > el.clientWidth) {
        e.preventDefault();
        el.scrollLeft += e.deltaY;
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    const el = scroller.current;
    const a = anchor.current;
    anchor.current = null;
    if (el && a) el.scrollLeft = 12 + a.t * pps - a.x;
  }, [pps]);

  const ticks = useMemo(() => {
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60];
    const major = steps.find((s) => s * pps >= 70) ?? 60;
    const out: { t: number; major: boolean }[] = [];
    const minor = major / 5;
    for (let t = 0; t <= d + 1e-6; t += minor) {
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      out.push({ t, major: isMajor });
    }
    return { out, major };
  }, [d, pps]);

  const seekFrom = (e: React.PointerEvent) => {
    const el = scroller.current!;
    const r = el.getBoundingClientRect();
    const x = e.clientX - r.left + el.scrollLeft - 12;
    onSeek(Math.max(0, Math.min(d, x / pps)));
  };

  const active = layout.pages.findIndex((p) => time >= p.start && time < p.end);
  const pages = useRef(layout.pages);
  pages.current = layout.pages;
  const seek = useRef(onSeek);
  seek.current = onSeek;
  const open = useRef(onOpen);
  open.current = onOpen;
  const pick = useCallback((i: number) => seek.current(pages.current[i].start + 0.01), []);
  const openClip = useCallback((i: number) => open.current?.(i), []);

  return (
    <>
      <div className="tl-toolbar">
        {toolbar}
        <span className="spacer" />
        <div className="tl-zoom">
          <button className="btn btn-sm icon-btn btn-ghost" aria-label="Afastar" onClick={() => setZoom((z) => Math.max(1, z / 1.5))}>
            <IconZoomOut size={15} />
          </button>
          <div className="slider" style={{ flex: 1 }}>
            <input
              type="range"
              min={1}
              max={12}
              step={0.1}
              value={zoom}
              aria-label="Zoom da timeline"
              style={{ ['--p' as string]: `${((zoom - 1) / 11) * 100}%` }}
              onChange={(e) => setZoom(Number(e.target.value))}
            />
          </div>
          <button className="btn btn-sm icon-btn btn-ghost" aria-label="Aproximar" onClick={() => setZoom((z) => Math.min(12, z * 1.5))}>
            <IconZoomIn size={15} />
          </button>
        </div>
      </div>
      <div className="tl-scroll" ref={scroller}>
        <div
          className="tl-content"
          style={{ width: total }}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('.tl-clip')) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            seekFrom(e);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1 && !(e.target as HTMLElement).closest('.tl-clip')) seekFrom(e);
          }}
        >
          <div className="tl-ruler">
            {ticks.out.map((tk, i) => (
              <span key={i} className={`tl-tick${tk.major ? '' : ' minor'}`} style={{ left: 12 + tk.t * pps }}>
                {tk.major ? fmt(tk.t, ticks.major) : ''}
              </span>
            ))}
          </div>
          <div className="tl-track" style={{ marginRight: 28 }}>
            <Clips pages={layout.pages} pps={pps} active={active} onPick={pick} onOpen={openClip} />
          </div>
          <div className="tl-track video" style={{ width: d * pps }}>
            <Filmstrip thumbs={thumbs} duration={d} pps={pps} />
          </div>
          <span ref={head} className="tl-head" style={{ left: 12 + time * pps }} />
        </div>
      </div>
    </>
  );
}

function fmt(t: number, major: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return major < 1 ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${m}:${Math.round(s).toString().padStart(2, '0')}`;
}
