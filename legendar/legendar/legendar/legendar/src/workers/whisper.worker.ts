/// <reference lib="webworker" />
import { pipeline, env, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';

env.allowLocalModels = false;

export type LocalModel = 'base' | 'small';

const MODEL_IDS: Record<LocalModel, string> = {
  base: 'onnx-community/whisper-base_timestamped',
  small: 'onnx-community/whisper-small_timestamped',
};

type InMsg = { type: 'run'; audio: Float32Array; language: string; model: LocalModel };

export type OutMsg =
  | { type: 'download'; progress: number; loadedBytes: number; totalBytes: number }
  | { type: 'status'; status: 'loading' | 'transcribing' }
  | { type: 'result'; words: { text: string; start: number; end: number }[]; device: string }
  | { type: 'error'; message: string };

let cached: { key: string; pipe: AutomaticSpeechRecognitionPipeline; device: string } | null = null;

async function hasWebGpu(): Promise<boolean> {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
    if (!gpu) return false;
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

async function getPipe(model: LocalModel) {
  const webgpu = await hasWebGpu();
  const device = webgpu ? 'webgpu' : 'wasm';
  const key = `${model}:${device}`;
  if (cached?.key === key) return cached;

  const files = new Map<string, { loaded: number; total: number }>();
  const post = (m: OutMsg) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
  post({ type: 'status', status: 'loading' });

  const pipe = (await pipeline('automatic-speech-recognition', MODEL_IDS[model], {
    device,
    dtype: webgpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : { encoder_model: 'q8', decoder_model_merged: 'q8' },
    progress_callback: (e: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (e.status === 'progress' && e.file) {
        files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        post({ type: 'download', progress: total ? loaded / total : 0, loadedBytes: loaded, totalBytes: total });
      }
    },
  })) as AutomaticSpeechRecognitionPipeline;
  cached = { key, pipe, device };
  return cached;
}

self.onmessage = async (ev: MessageEvent<InMsg>) => {
  const post = (m: OutMsg) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m);
  const msg = ev.data;
  if (msg.type !== 'run') return;
  try {
    const { pipe, device } = await getPipe(msg.model);
    post({ type: 'status', status: 'transcribing' });
    const out = (await pipe(msg.audio, {
      return_timestamps: 'word',
      chunk_length_s: 30,
      stride_length_s: 5,
      language: msg.language,
      task: 'transcribe',
    })) as { text: string; chunks?: { text: string; timestamp: [number | null, number | null] }[] };

    const dur = msg.audio.length / 16000;
    const chunks = out.chunks ?? [];
    const words = chunks
      .map((c, i) => {
        const start = Math.max(0, Math.min(c.timestamp[0] ?? 0, dur));
        const nextStart = chunks[i + 1]?.timestamp[0] ?? dur;
        const rawEnd = c.timestamp[1];
        const end = Math.max(start, Math.min(rawEnd !== null && rawEnd >= start ? rawEnd : nextStart, dur));
        return { text: c.text.trim(), start, end };
      })
      .filter((w) => w.text.length > 0);
    post({ type: 'result', words, device });
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
