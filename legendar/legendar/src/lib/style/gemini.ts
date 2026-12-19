import { BufferTarget, Conversion, Mp4OutputFormat, Output } from 'mediabunny';
import { openInput } from '../media/probe';
import { allFonts, loadGoogleCatalog } from '../captions/fontCatalog';
import type { FontCategory } from '../captions/fontCatalog';

/** Resposta do Gemini (api/gemini.ts). Tudo opcional por segurança. */
export interface GeminiAnalysis {
  found?: boolean;
  images?: { hasCaption?: boolean; lines?: string[]; highlightedWord?: string | null }[];
  font?: { family?: string; alternatives?: string[]; category?: FontCategory; weight?: number; italic?: boolean; uppercase?: boolean; monospace?: boolean; slabSerif?: boolean; letterSpacing?: 'tight' | 'normal' | 'wide'; rough?: boolean };
  emphasis?: { present?: boolean; family?: string; alternatives?: string[]; category?: FontCategory; weight?: number; italic?: boolean; sizeRatio?: number; color?: string; every?: number };
  textColor?: string;
  stroke?: { present?: boolean; color?: string; thickness?: 'thin' | 'medium' | 'thick' };
  shadow?: { present?: boolean; soft?: boolean; color?: string };
  highlight?: { type?: 'none' | 'color' | 'box' | 'scale'; color?: string; textColorOnBox?: string };
  lineBackground?: { present?: boolean; color?: string; opacity?: number };
  layout?: { align?: 'center' | 'left'; centerY?: number; maxLines?: number; maxWordsVisible?: number; typicalWordsPerPage?: number };
  animation?: { page?: string; word?: string; wordsAppearOneByOne?: boolean; durationSec?: number; description?: string };
  punctuation?: boolean;
}

/** Excerto pequeno do vídeo (360p, sem som, ~15 s) para caber no limite de envio. */
export async function makeClip(file: Blob, duration: number, seconds = 15): Promise<{ blob: Blob; start: number; end: number }> {
  const len = Math.min(seconds, duration);
  const start = Math.max(0, Math.min(duration - len, duration * 0.08));
  const end = start + len;
  const input = openInput(file);
  try {
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const conv = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      trim: { start, end },
      video: { width: 360, codec: 'avc', bitrate: 600_000, forceTranscode: true, frameRate: 15 },
      audio: { discard: true },
      showWarnings: false,
    });
    if (!conv.isValid) throw new Error('Não foi possível reduzir o vídeo.');
    await conv.execute();
    const buf = (output.target as BufferTarget).buffer;
    if (!buf) throw new Error('Excerto vazio');
    return { blob: new Blob([buf], { type: 'video/mp4' }), start, end };
  } finally {
    input.dispose();
  }
}

export async function callGemini(clip: { blob: Blob; start: number; end: number }, images: Blob[]): Promise<{ analysis: GeminiAnalysis; model: string }> {
  await loadGoogleCatalog().catch(() => []);
  const fonts = allFonts()
    .filter((d) => d.src !== 'custom')
    .map((d) => d.family)
    .join(', ');
  const fd = new FormData();
  fd.append('video', clip.blob, 'clip.mp4');
  images.forEach((b, i) => fd.append('image', b, `c${i}.jpg`));
  fd.append('duration', String(clip.end - clip.start));
  fd.append('fps', '5');
  fd.append('fonts', fonts);
  const res = await fetch('/api/gemini', { method: 'POST', body: fd });
  const body = (await res.json().catch(() => ({}))) as { analysis?: GeminiAnalysis; model?: string; error?: { message: string; code: string } };
  if (!res.ok || !body.analysis) {
    const err = new Error(body.error?.message ?? `Erro ${res.status} no Gemini`) as Error & { code?: string };
    err.code = body.error?.code;
    throw err;
  }
  return { analysis: body.analysis, model: body.model ?? '' };
}
