import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CanvasSink } from 'mediabunny';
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
  onSeek: (t: number) => void;
  toolbar: ReactNode;
}

const THUMB_H = 52;

/** Miniaturas do vídeo para a pista da timeline (geradas uma vez). */
function useFilmstrip(file: Blob, duration: number, aspect: number) {
  const [thumbs, setThumbs] = useState<{ t: number; url: string }[]>([]);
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
        const out: { t: number; url: string }[] = [];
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

export function Timeline({ file, duration, aspect, layout, time, playing, onSeek, toolbar }: Props) {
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

  // Mantém a cabeça de leitura visível durante a reprodução.
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing) return;
    const x = 12 + time * pps;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 60) el.scrollLeft = x - el.clientWidth * 0.3;
  }, [time, pps, playing]);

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

  const thumbW = THUMB_H * aspect;
  const step = thumbs.length > 1 ? thumbs[1].t - thumbs[0].t : d;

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
            {layout.pages.map((p, i) => {
              const on = time >= p.start && time < p.end;
              const text = p.lines.flat().map((w) => w.word.text).join(' ');
              return (
                <button
                  key={i}
                  className={`tl-clip${on ? ' on' : ''}`}
                  style={{ left: p.start * pps, width: Math.max(4, (p.end - p.start) * pps - 2) }}
                  title={text}
                  onClick={() => onSeek(p.start + 0.01)}
                >
                  <span>{text}</span>
                </button>
              );
            })}
          </div>
          <div className="tl-track video" style={{ width: d * pps }}>
            <div className="tl-strip">
              {thumbs.map((th) => (
                <img key={th.t} src={th.url} alt="" style={{ position: 'absolute', left: th.t * pps, width: Math.max(thumbW, step * pps + 1), height: '100%' }} draggable={false} />
              ))}
            </div>
          </div>
          <span className="tl-head" style={{ left: 12 + time * pps }} />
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
