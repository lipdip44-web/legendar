import type { PageAnimation, WordAnimation } from '../types';
import type { RGB } from './colors';
import { colorMask, maskBounds, type Box, type Img } from './raster';

export interface MotionResult {
  pageAnimation: PageAnimation;
  wordAnimation: WordAnimation;
  /** Nº de mudanças de bloco observadas (para indicar confiança) */
  events: number;
  /** Duração média de um bloco no ecrã, em segundos */
  avgPageSeconds: number | null;
}

interface FrameStat {
  t: number;
  count: number;
  box: Box | null;
  sig: Uint8Array; // assinatura reduzida da máscara (32x8)
  mask: Uint8Array;
}

/** Diferença ao nível do píxel: |A xor B| / |A or B|. */
function maskDiff(a: Uint8Array, b: Uint8Array): number {
  let x = 0;
  let o = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] | b[i]) o++;
    if (a[i] !== b[i]) x++;
  }
  return o ? x / o : 0;
}

const SIG_W = 32;
const SIG_H = 8;

function signature(mask: Uint8Array, w: number, h: number): Uint8Array {
  const sig = new Uint8Array(SIG_W * SIG_H);
  const counts = new Uint16Array(SIG_W * SIG_H);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(SIG_H - 1, ((y * SIG_H) / h) | 0);
    for (let x = 0; x < w; x++) {
      const sx = Math.min(SIG_W - 1, ((x * SIG_W) / w) | 0);
      counts[sy * SIG_W + sx] += mask[y * w + x];
    }
  }
  const cell = (w / SIG_W) * (h / SIG_H);
  for (let i = 0; i < sig.length; i++) sig[i] = counts[i] > cell * 0.06 ? 1 : 0;
  return sig;
}

/**
 * Analisa uma sequência de frames (≈15 fps) para perceber como as legendas entram:
 * crescem (pop), sobem (slide/bounce), aparecem devagar (fade), ou palavra a palavra.
 */
export function analyseMotion(
  frames: { t: number; img: Img }[],
  band: { y0: number; y1: number },
  colors: RGB[],
  tol: number,
  maskFn?: (img: Img, box: Box) => { mask: Uint8Array; w: number; h: number },
): MotionResult {
  const stats: FrameStat[] = frames.map(({ t, img }) => {
    const box: Box = { x0: 0, y0: Math.max(0, Math.floor(band.y0 * img.h)), x1: img.w, y1: Math.min(img.h, Math.ceil(band.y1 * img.h)) };
    const { mask, w, h } = maskFn ? maskFn(img, box) : colorMask(img, box, colors, tol);
    let count = 0;
    for (let i = 0; i < mask.length; i++) count += mask[i];
    return { t, count, box: count > 30 ? maskBounds(mask, w, h) : null, sig: signature(mask, w, h), mask };
  });

  const votes: Record<PageAnimation, number> = { none: 0, pop: 0, fade: 0, slide: 0, bounce: 0 };
  let appendVotes = 0;
  let replaceVotes = 0;
  const changeTimes: number[] = [];

  for (let i = 1; i < stats.length - 4; i++) {
    const prev = stats[i - 1];
    const cur = stats[i];
    if (!cur.box) continue;
    const appeared = !prev.box;
    const changed = appeared || maskDiff(prev.mask, cur.mask) > 0.5;
    if (!changed) continue;

    // Ignora frames intermédios de uma animação (o frame anterior também já era mudança).
    if (changeTimes.length && cur.t - changeTimes[changeTimes.length - 1] < 0.2) continue;
    // Se o texto anterior continua lá e só cresceu para a direita/baixo → palavra a palavra.
    if (prev.box && cur.box) {
      const kept = overlapKept(prev.mask, cur.mask);
      if (kept > 0.85 && cur.count > prev.count * 1.1) appendVotes++;
      else replaceVotes++;
    }
    changeTimes.push(cur.t);

    const seq = stats.slice(i, i + 5).filter((s) => s.box);
    if (seq.length < 3) continue;
    const width = (s: FrameStat) => s.box!.x1 - s.box!.x0;
    const height = (s: FrameStat) => s.box!.y1 - s.box!.y0;
    const cy = (s: FrameStat) => (s.box!.y0 + s.box!.y1) / 2;
    const final = seq[seq.length - 1];
    const wRatio = width(seq[0]) / Math.max(1, width(final));
    const hRatio = height(seq[0]) / Math.max(1, height(final));
    const dy = (cy(seq[0]) - cy(final)) / Math.max(1, height(final));
    const countRatio = seq[0].count / Math.max(1, final.count);
    const overshoot = seq.some((s) => width(s) > width(final) * 1.04);

    if (wRatio < 0.965 && hRatio < 0.975) votes[overshoot && dy > 0.08 ? 'bounce' : 'pop']++;
    else if (dy > 0.1) votes[overshoot ? 'bounce' : 'slide']++;
    else if (countRatio < 0.8) votes.fade++;
    else votes.none++;
  }

  const events = changeTimes.length;
  let pageAnimation: PageAnimation = 'none';
  let best = 0;
  for (const k of Object.keys(votes) as PageAnimation[]) {
    if (votes[k] > best) {
      best = votes[k];
      pageAnimation = k;
    }
  }
  const avg =
    changeTimes.length > 1 ? (changeTimes[changeTimes.length - 1] - changeTimes[0]) / (changeTimes.length - 1) : null;

  return {
    pageAnimation: events ? pageAnimation : 'pop',
    wordAnimation: appendVotes > replaceVotes && appendVotes >= 2 ? 'reveal' : 'none',
    events,
    avgPageSeconds: avg,
  };
}

function overlapKept(prev: Uint8Array, cur: Uint8Array): number {
  let had = 0;
  let kept = 0;
  for (let i = 0; i < prev.length; i++) {
    if (prev[i]) {
      had++;
      if (cur[i]) kept++;
    }
  }
  return had ? kept / had : 0;
}
