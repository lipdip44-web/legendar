import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import type { VideoMeta } from '../types';

export class MediaError extends Error {}

export function openInput(file: Blob): Input {
  return new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
}

export interface ProbeResult {
  meta: VideoMeta;
  hasAudio: boolean;
  thumbnail: string;
}

/** Lê dimensões, duração e cria uma miniatura do vídeo. */
export async function probeVideo(file: Blob): Promise<ProbeResult> {
  const input = openInput(file);
  try {
    const video = await input.getPrimaryVideoTrack();
    if (!video) throw new MediaError('Este ficheiro não tem vídeo.');
    if (!(await video.canDecode())) {
      throw new MediaError('O teu navegador não consegue ler este formato de vídeo. Experimenta um MP4 (H.264) no Chrome ou Edge.');
    }
    const audio = await input.getPrimaryAudioTrack();
    const width = await video.getDisplayWidth();
    const height = await video.getDisplayHeight();
    const duration = await input.computeDuration();
    const thumbnail = await frameDataUrl(video, Math.min(1, duration * 0.2), 240);
    return { meta: { width, height, duration }, hasAudio: !!audio, thumbnail };
  } finally {
    input.dispose();
  }
}

async function frameDataUrl(
  track: NonNullable<Awaited<ReturnType<Input['getPrimaryVideoTrack']>>>,
  t: number,
  width: number,
): Promise<string> {
  const sink = new CanvasSink(track, { width });
  const wrapped = (await sink.getCanvas(t)) ?? (await sink.getCanvas(await track.getFirstTimestamp()));
  if (!wrapped) return '';
  return canvasToDataUrl(wrapped.canvas, 0.78);
}

export async function canvasToDataUrl(canvas: HTMLCanvasElement | OffscreenCanvas, quality = 0.85): Promise<string> {
  if (canvas instanceof HTMLCanvasElement) return canvas.toDataURL('image/jpeg', quality);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  return blobToDataUrl(blob);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export function isVertical(meta: VideoMeta): boolean {
  return meta.height > meta.width;
}
