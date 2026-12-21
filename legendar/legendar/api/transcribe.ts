import { errorResponse, forwardGroqError, GROQ_BASE, groqKey, json, STT_MODEL } from './_lib/groq.js';
import { foreignOrigin } from './_lib/groq.js';

// A Vercel limita o corpo do pedido a ~4.5 MB. O cliente comprime o áudio (Opus mono)
// e divide-o em partes, por isso cada pedido fica bem abaixo disso.
const MAX_BYTES = 4_400_000;
const LANGS = new Set(['pt', 'en', 'es', 'fr', 'it', 'de', 'da']);

interface GroqWord {
  word: string;
  start: number;
  end: number;
}
interface GroqVerbose {
  text?: string;
  language?: string;
  duration?: number;
  words?: GroqWord[];
  segments?: { start: number; end: number; text: string }[];
}

export async function POST(request: Request): Promise<Response> {
  const blocked = foreignOrigin(request);
  if (blocked) return blocked;
  const key = groqKey();
  if (!key) return errorResponse('no_cloud', 'O motor na nuvem não está configurado (falta GROQ_API_KEY).', 501);

  const len = Number(request.headers.get('content-length') ?? '0');
  if (len > MAX_BYTES) return errorResponse('too_large', 'Parte de áudio demasiado grande.', 413);

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse('bad_request', 'Pedido inválido.', 400);
  }
  const file = form.get('file');
  if (!(file instanceof Blob) || file.size === 0) return errorResponse('bad_request', 'Falta o ficheiro de áudio.', 400);
  if (file.size > MAX_BYTES) return errorResponse('too_large', 'Parte de áudio demasiado grande.', 413);

  const lang = String(form.get('language') ?? '').toLowerCase();
  const prompt = String(form.get('prompt') ?? '').slice(0, 600);

  const upstream = new FormData();
  const filename = file instanceof File && file.name ? file.name : 'audio.webm';
  upstream.append('file', file, filename);
  upstream.append('model', STT_MODEL);
  upstream.append('response_format', 'verbose_json');
  upstream.append('timestamp_granularities[]', 'word');
  upstream.append('timestamp_granularities[]', 'segment');
  upstream.append('temperature', '0');
  if (LANGS.has(lang)) upstream.append('language', lang);
  if (prompt) upstream.append('prompt', prompt);

  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE}/audio/transcriptions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: upstream,
    });
  } catch {
    return errorResponse('network', 'Não foi possível contactar o Groq.', 502);
  }
  if (!res.ok) return forwardGroqError(res);

  const data = (await res.json()) as GroqVerbose;
  return json({
    text: data.text ?? '',
    language: data.language ?? lang ?? null,
    duration: data.duration ?? null,
    words: (data.words ?? []).map((w) => ({ text: w.word, start: w.start, end: w.end })),
    segments: (data.segments ?? []).map((s) => ({ start: s.start, end: s.end, text: s.text })),
  });
}
