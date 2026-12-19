import { BufferTarget, canEncodeAudio, Conversion, Output, Quality, WavOutputFormat, WebMOutputFormat } from 'mediabunny';
import { MediaError, openInput } from './probe';

export interface AudioChunk {
  blob: Blob;
  /** Início do troço no vídeo, em segundos */
  offset: number;
  /** Fim do troço "útil" (sem a sobreposição) */
  end: number;
  filename: string;
}

const OVERLAP = 1.5;

/**
 * Extrai o áudio comprimido (Opus mono 32 kbps; WAV 16 kHz como alternativa) em troços
 * que cabem no limite de 4.5 MB das funções da Vercel.
 */
export async function extractAudioChunks(
  file: Blob,
  duration: number,
  onProgress?: (p: number) => void,
  forceWav = false,
): Promise<AudioChunk[]> {
  const opus =
    !forceWav && (await canEncodeAudio('opus', { numberOfChannels: 1, sampleRate: 48000, bitrate: 32000 }).catch(() => false));
  // 32 kbps ≈ 4 KB/s → 600 s ≈ 2.4 MB ; WAV 16 kHz s16 = 32 KB/s → 120 s ≈ 3.8 MB
  const chunkLen = opus ? 600 : 120;
  const chunks: AudioChunk[] = [];
  const n = Math.max(1, Math.ceil(duration / chunkLen));
  try {
    for (let i = 0; i < n; i++) {
      const start = i * chunkLen;
      const end = Math.min(duration, (i + 1) * chunkLen);
      const trimEnd = i === n - 1 ? undefined : Math.min(duration, end + OVERLAP);
      const trim = n === 1 ? undefined : { start, end: trimEnd };
      const blob = await convertAudio(file, opus, trim, (p) => onProgress?.((i + p) / n));
      chunks.push({ blob, offset: start, end, filename: opus ? `audio-${i}.webm` : `audio-${i}.wav` });
    }
  } catch (e) {
    // Se o Opus falhar neste navegador, recorre a WAV (maior, mas universal).
    if (opus) return extractAudioChunks(file, duration, onProgress, true);
    throw e;
  }
  onProgress?.(1);
  return chunks;
}

async function convertAudio(
  file: Blob,
  opus: boolean,
  trim: { start: number; end?: number } | undefined,
  onProgress: (p: number) => void,
): Promise<Blob> {
  const input = openInput(file);
  try {
    if (!(await input.getPrimaryAudioTrack())) throw new MediaError('Este vídeo não tem som para transcrever.');
    const output = new Output({
      format: opus ? new WebMOutputFormat() : new WavOutputFormat(),
      target: new BufferTarget(),
    });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { discard: true },
      audio: opus
        ? { codec: 'opus', numberOfChannels: 1, sampleRate: 48000, quality: new Quality({ bitrate: 32000 }), forceTranscode: true }
        : { codec: 'pcm-s16', numberOfChannels: 1, sampleRate: 16000, forceTranscode: true },
      trim,
      showWarnings: false,
    });
    if (!conversion.isValid) throw invalid(conversion);
    conversion.onProgress = onProgress;
    await conversion.execute();
    const buf = output.target.buffer;
    if (!buf) throw new MediaError('Falha ao extrair o áudio.');
    return new Blob([buf], { type: opus ? 'audio/webm' : 'audio/wav' });
  } finally {
    input.dispose();
  }
}

/** Áudio mono a 16 kHz em Float32, como o Whisper local precisa. */
export async function extractPcm16k(file: Blob, onProgress?: (p: number) => void): Promise<Float32Array> {
  const input = openInput(file);
  try {
    if (!(await input.getPrimaryAudioTrack())) throw new MediaError('Este vídeo não tem som para transcrever.');
    const output = new Output({ format: new WavOutputFormat(), target: new BufferTarget() });
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { discard: true },
      audio: { codec: 'pcm-f32', numberOfChannels: 1, sampleRate: 16000, forceTranscode: true },
      showWarnings: false,
    });
    if (!conversion.isValid) throw invalid(conversion);
    if (onProgress) conversion.onProgress = onProgress;
    await conversion.execute();
    const buf = output.target.buffer;
    if (!buf) throw new MediaError('Falha ao extrair o áudio.');
    return parseWavFloat32(buf);
  } finally {
    input.dispose();
  }
}

/** Lê o bloco "data" de um WAV PCM float32 ou s16. */
export function parseWavFloat32(buf: ArrayBuffer): Float32Array {
  const view = new DataView(buf);
  let pos = 12;
  let format = 3;
  let bits = 32;
  while (pos + 8 <= view.byteLength) {
    const id = String.fromCharCode(view.getUint8(pos), view.getUint8(pos + 1), view.getUint8(pos + 2), view.getUint8(pos + 3));
    let size = view.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === 'fmt ') {
      format = view.getUint16(body, true);
      bits = view.getUint16(body + 14, true);
      if (format === 0xfffe) format = view.getUint16(body + 24, true); // WAVE_FORMAT_EXTENSIBLE
    } else if (id === 'data') {
      if (size === 0 || body + size > view.byteLength) size = view.byteLength - body;
      if (format === 3 && bits === 32) {
        const out = new Float32Array(size / 4);
        for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(body + i * 4, true);
        return out;
      }
      if (format === 1 && bits === 16) {
        const out = new Float32Array(size / 2);
        for (let i = 0; i < out.length; i++) out[i] = view.getInt16(body + i * 2, true) / 32768;
        return out;
      }
      throw new MediaError('Formato de áudio inesperado.');
    }
    pos = body + size + (size % 2);
  }
  throw new MediaError('Áudio vazio.');
}

function invalid(c: Conversion): MediaError {
  const reasons = c.discardedTracks.map((d) => `${d.track.type}: ${d.reason}`).join(', ');
  console.warn('Conversão inválida', c.discardedTracks);
  return new MediaError(`Não foi possível ler o áudio deste vídeo${reasons ? ` (${reasons})` : ''}.`);
}
