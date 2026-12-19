export { cloudHealth } from '../health';
import type { Word } from '../types';
import { extractAudioChunks, extractPcm16k } from '../media/audio';
import { wordId } from '../captions/text';
import { aiEmphasis } from '../captions/emphasis';
import { mergeChunks, restorePunctuation, sanitize, type RawWord } from './align';
import type { LocalModel, OutMsg } from '../../workers/whisper.worker';

export type Engine = 'cloud' | 'local';

export interface TranscribeProgress {
  stage: 'audio' | 'upload' | 'model' | 'transcribing' | 'emphasis';
  /** 0..1 quando conhecido */
  progress?: number;
  detail?: string;
}

export class TranscribeError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export async function transcribe(
  file: Blob,
  duration: number,
  opts: { engine: Engine; language: string; localModel: LocalModel; vocabulary?: string; emphasis?: boolean },
  onProgress: (p: TranscribeProgress) => void,
): Promise<Word[]> {
  const raw = opts.engine === 'cloud' ? await transcribeCloud(file, duration, opts, onProgress) : await transcribeLocal(file, opts, onProgress);
  const clean = sanitize(raw);
  if (!clean.length) throw new TranscribeError('Não foi detetada fala neste vídeo.', 'empty');
  const words: Word[] = clean.map((w) => ({ id: wordId(), text: w.text, start: w.start, end: w.end }));
  // Palavras-chave escolhidas pela IA gratuita (se disponível); senão ficam automáticas (heurística).
  if (opts.emphasis !== false) {
    onProgress({ stage: 'emphasis' });
    const ids = await aiEmphasis(words, opts.language, 3);
    if (ids) for (const w of words) w.emphasis = ids.has(w.id);
  }
  return words;
}

async function transcribeCloud(
  file: Blob,
  duration: number,
  opts: { language: string; vocabulary?: string },
  onProgress: (p: TranscribeProgress) => void,
): Promise<RawWord[]> {
  onProgress({ stage: 'audio', progress: 0 });
  const chunks = await extractAudioChunks(file, duration, (p) => onProgress({ stage: 'audio', progress: p }));
  const parts: { words: RawWord[]; offset: number; end: number; last: boolean }[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    onProgress({ stage: 'upload', progress: i / chunks.length });
    const form = new FormData();
    form.append('file', c.blob, c.filename);
    if (opts.language && opts.language !== 'auto') form.append('language', opts.language);
    if (opts.vocabulary) form.append('prompt', opts.vocabulary);
    const res = await fetch('/api/transcribe', { method: 'POST', body: form });
    if (!res.ok) {
      let message = `Erro ${res.status} na transcrição.`;
      let code = 'http';
      try {
        const body = (await res.json()) as { error?: { message: string; code: string } };
        if (body.error) {
          message = body.error.message;
          code = body.error.code;
        }
      } catch {
        /* ignora */
      }
      throw new TranscribeError(message, code);
    }
    const data = (await res.json()) as { text: string; words: RawWord[]; segments: { text: string }[] };
    const full = data.segments?.length ? data.segments.map((s) => s.text).join(' ') : data.text;
    parts.push({ words: restorePunctuation(data.words, full), offset: c.offset, end: c.end - c.offset, last: i === chunks.length - 1 });
  }
  onProgress({ stage: 'upload', progress: 1 });
  return mergeChunks(parts);
}

let worker: Worker | null = null;

async function transcribeLocal(
  file: Blob,
  opts: { language: string; localModel: LocalModel },
  onProgress: (p: TranscribeProgress) => void,
): Promise<RawWord[]> {
  onProgress({ stage: 'audio', progress: 0 });
  const audio = await extractPcm16k(file, (p) => onProgress({ stage: 'audio', progress: p }));
  if (!worker) worker = new Worker(new URL('../../workers/whisper.worker.ts', import.meta.url), { type: 'module' });
  const w = worker;
  const language = opts.language === 'auto' ? 'pt' : opts.language;

  return new Promise<RawWord[]>((resolve, reject) => {
    w.onmessage = (ev: MessageEvent<OutMsg>) => {
      const m = ev.data;
      if (m.type === 'download') {
        const mb = (n: number) => `${Math.round(n / 1e6)} MB`;
        onProgress({ stage: 'model', progress: m.progress, detail: m.totalBytes ? `${mb(m.loadedBytes)} de ${mb(m.totalBytes)}` : undefined });
      } else if (m.type === 'status') {
        onProgress({ stage: m.status === 'loading' ? 'model' : 'transcribing' });
      } else if (m.type === 'result') {
        resolve(m.words);
      } else if (m.type === 'error') {
        reject(new TranscribeError(friendlyLocalError(m.message), 'local'));
      }
    };
    w.onerror = (e) => reject(new TranscribeError(`O motor local falhou: ${e.message}`, 'local'));
    w.postMessage({ type: 'run', audio, language, model: opts.localModel }, [audio.buffer]);
  });
}

function friendlyLocalError(msg: string): string {
  if (/fetch|network|load|404|403/i.test(msg)) {
    return 'Não foi possível descarregar o modelo de transcrição. Verifica a ligação à internet e tenta de novo (só é preciso da primeira vez).';
  }
  if (/memory|allocation|OOM/i.test(msg)) {
    return 'O computador ficou sem memória. Escolhe o modelo "Rápido" nas definições ou usa um vídeo mais curto.';
  }
  return `O motor local falhou: ${msg}`;
}
