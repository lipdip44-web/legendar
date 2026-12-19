import { BufferTarget, canEncodeAudio, canEncodeVideo, Conversion, ConversionCanceledError, Mp4OutputFormat, Output, Quality } from 'mediabunny';
import type { CaptionStyle, Word } from '../types';
import { ensureStyleFonts } from '../captions/fonts';
import { layoutCaptions } from '../captions/layout';
import { drawCaptions } from '../captions/render';
import { MediaError, openInput } from './probe';

export type ExportQuality = '720' | '1080' | 'original';

export interface ExportJob {
  promise: Promise<Blob>;
  cancel: () => void;
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/**
 * Grava as legendas no vídeo (H.264 + áudio original) usando WebCodecs, com aceleração
 * por hardware quando disponível. Tudo acontece no navegador.
 */
export function exportVideo(
  file: Blob,
  words: Word[],
  style: CaptionStyle,
  source: { width: number; height: number },
  quality: ExportQuality,
  onProgress: (p: number) => void,
): ExportJob {
  let conversion: Conversion | null = null;
  let canceled = false;

  const promise = (async () => {
    await ensureStyleFonts(style);

    const target = quality === '720' ? 720 : quality === '1080' ? 1080 : Infinity;
    const scale = Math.min(1, target / Math.min(source.width, source.height));
    const outW = even(source.width * scale);
    const outH = even(source.height * scale);

    if (!(await canEncodeVideo('avc', { width: outW, height: outH }).catch(() => false))) {
      throw new MediaError('O teu navegador não consegue criar vídeo H.264. Usa o Chrome ou o Edge atualizados.');
    }

    // O layout é feito no espaço de píxeis do vídeo original; o canvas de saída escala.
    const layout = layoutCaptions(words, style, source.width, source.height);
    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext('2d', { alpha: false })!;
    const k = outW / source.width;

    const input = openInput(file);
    try {
      const output = new Output({
        format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
        target: new BufferTarget(),
      });
      conversion = await Conversion.init({
        input,
        output,
        tracks: 'primary',
        video: {
          forceTranscode: true,
          codec: 'avc',
          allowTransformationMetadata: false,
          quality: new Quality(quality === '720' ? 'high' : 'very-high'),
          processedWidth: outW,
          processedHeight: outH,
          process: (sample) => {
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            sample.draw(ctx, 0, 0, outW, outH);
            ctx.setTransform(k, 0, 0, k, 0, 0);
            drawCaptions(ctx, layout, style, sample.timestamp, source.width, source.height, { pixelScale: k });
            return canvas;
          },
        },
        // Copia o som original quando o MP4 o aceita (sem perdas); senão codifica em AAC ou Opus.
        audio: async (track) => {
          const codec = await track.getCodec();
          if (codec === 'aac' || codec === 'mp3' || codec === 'opus') return {};
          if (await canEncodeAudio('aac').catch(() => false)) return { codec: 'aac', quality: new Quality({ bitrate: 192000 }) };
          return { codec: 'opus', quality: new Quality({ bitrate: 160000 }) };
        },
        showWarnings: false,
      });
      if (!conversion.isValid) {
        const reasons = conversion.discardedTracks.map((d) => d.reason).join(', ');
        throw new MediaError(`Não foi possível exportar este vídeo (${reasons || 'formato não suportado'}).`);
      }
      if (canceled) await conversion.cancel();
      conversion.onProgress = (p) => onProgress(p);
      await conversion.execute();
      const buf = output.target.buffer;
      if (!buf) throw new MediaError('A exportação falhou.');
      onProgress(1);
      return new Blob([buf], { type: 'video/mp4' });
    } catch (e) {
      if (e instanceof ConversionCanceledError) throw new MediaError('Exportação cancelada.');
      throw e;
    } finally {
      input.dispose();
    }
  })();

  return {
    promise,
    cancel: () => {
      canceled = true;
      void conversion?.cancel();
    },
  };
}
