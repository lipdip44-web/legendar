import type { CaptionStyle, Word } from '../types';
import { layoutCaptions } from './layout';

function ts(sec: number, sep: ',' | '.'): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const r = ms % 1000;
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)}${sep}${p(r, 3)}`;
}

/** Gera SRT com os mesmos blocos que aparecem no vídeo (texto natural, com pontuação). */
export function toSrt(words: Word[], style: CaptionStyle, w: number, h: number): string {
  const natural = { ...style, uppercase: false, removePunctuation: false };
  const { pages } = layoutCaptions(words, natural, w, h);
  return pages
    .map((p, i) => {
      const text = p.lines.map((l) => l.map((pw) => pw.word.text.trim()).join(' ')).join('\n');
      return `${i + 1}\n${ts(p.start, ',')} --> ${ts(p.end, ',')}\n${text}\n`;
    })
    .join('\n');
}

export function toVtt(words: Word[], style: CaptionStyle, w: number, h: number): string {
  return 'WEBVTT\n\n' + toSrt(words, style, w, h).replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
