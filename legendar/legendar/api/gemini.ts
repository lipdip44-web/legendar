import { errorResponse, geminiKey, json } from './_lib/groq.js';

/**
 * Análise do estilo de legendas com o Google Gemini (plano gratuito).
 * Recebe um excerto do vídeo já reduzido (≤ 4 MB) e recortes nítidos das legendas, e devolve
 * uma descrição estruturada: texto exato, fontes prováveis, cores, contorno, posição e animação.
 * A chave fica só no servidor (variável GEMINI_API_KEY na Vercel).
 */
const BASE = (process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/$/, '');
// Modelos gratuitos, por ordem de preferência; cada um tem a sua própria quota.
const MODELS = (process.env.GEMINI_MODELS || 'gemini-3.5-flash,gemini-3-flash-preview,gemini-2.5-flash,gemini-2.5-flash-lite')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_BYTES = 4_300_000;


function prompt(images: number, duration: number, fonts: string): string {
  return `You are an expert motion designer and typographer. The VIDEO is a ${duration.toFixed(1)} s excerpt of a vertical social-media video with burned-in, word-synchronised spoken captions. After the video come ${images} still IMAGES (in order): sharp crops/frames containing those captions.

Study the captions carefully (ignore logos, usernames, app UI, and text that belongs to the scene).
Many caption styles mix two typefaces: a main face and an EMPHASIS face used for key words (often a large italic serif, a script, or a different colour/size).

Return ONLY JSON with exactly these keys:
{
 "found": bool,
 "images": [ {"hasCaption": bool, "lines": [string], "highlightedWord": string|null} ],   // one per IMAGE, in order. lines = the caption text EXACTLY as displayed (same case, punctuation), one string per visual line; wrap words drawn in the emphasis face in *asterisks*
 "font": {"family": string, "alternatives": [string,string,string,string,string], "category": "sans"|"serif"|"display"|"handwritten"|"mono"|"condensed"|"rounded", "weight": 100-900, "italic": bool, "uppercase": bool, "monospace": bool, "slabSerif": bool, "letterSpacing": "tight"|"normal"|"wide", "rough": bool},
 "emphasis": {"present": bool, "family": string, "alternatives": [string,string,string], "category": string, "weight": int, "italic": bool, "sizeRatio": number, "color": "#RRGGBB", "every": int},
 "textColor": "#RRGGBB",
 "stroke": {"present": bool, "color": "#RRGGBB", "thickness": "thin"|"medium"|"thick"},
 "shadow": {"present": bool, "soft": bool, "color": "#RRGGBB"},
 "highlight": {"type": "none"|"color"|"box"|"scale", "color": "#RRGGBB", "textColorOnBox": "#RRGGBB"},
 "lineBackground": {"present": bool, "color": "#RRGGBB", "opacity": number},
 "layout": {"align": "center"|"left", "centerY": number, "maxLines": int, "maxWordsVisible": int, "typicalWordsPerPage": int},
 "animation": {"page": "none"|"pop"|"fade"|"slide"|"bounce", "word": "none"|"reveal"|"fade"|"rise"|"pop", "wordsAppearOneByOne": bool, "durationSec": number, "description": string},
 "punctuation": bool
}
Rules:
- "family"/"alternatives": font family names that look closest to the letters you see (compare letter shapes: a, g, e, R, serifs, stroke contrast, x-height, width, monospace or not, typewriter/rough edges). "family" MUST come from this list (Google Fonts, free open-source fonts, Fontshare and common system fonts): ${fonts}. If you recognise the real font and it is a commercial font missing from the list (e.g. Proxima Nova, Gilroy, Futura, Helvetica, Gotham, The Bold Font, Komika Axis), add its real name as the FIRST item of "alternatives", followed by the closest names from the list.
- sizeRatio = height of emphasis letters / height of main letters. centerY = vertical centre of the caption block, 0 = top, 1 = bottom.
- animation: "page" = how a whole block enters; "word" = how each new word appears when words are added one by one; describe precisely in "description".
- highlightedWord = the currently spoken word shown in a different COLOUR or with a box (karaoke), else null.`;
}

interface GeminiResp {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  error?: { code?: number; message?: string; status?: string };
}

export async function POST(request: Request): Promise<Response> {
  const key = geminiKey();
  if (!key) return errorResponse('no_gemini', 'O Gemini não está configurado (falta GEMINI_API_KEY).', 501);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return errorResponse('bad_request', 'Pedido inválido.', 400);
  }
  const video = form.get('video');
  const images = form.getAll('image').filter((x): x is File => typeof x !== 'string');
  const duration = Number(form.get('duration')) || 10;
  const fps = Math.min(8, Math.max(1, Number(form.get('fps')) || 4));
  const fonts = String(form.get('fonts') ?? '').slice(0, 90_000);
  let total = 0;
  for (const f of [video, ...images]) if (f && typeof f !== 'string') total += f.size;
  if (total > MAX_BYTES) return errorResponse('too_large', 'O excerto do vídeo é demasiado grande.', 413);

  const toB64 = async (f: File) => Buffer.from(await f.arrayBuffer()).toString('base64');
  const parts: unknown[] = [];
  if (video && typeof video !== 'string') parts.push({ inlineData: { mimeType: video.type || 'video/mp4', data: await toB64(video) }, videoMetadata: { fps } });
  for (const im of images.slice(0, 6)) parts.push({ inlineData: { mimeType: im.type || 'image/jpeg', data: await toB64(im) } });
  parts.push({ text: prompt(images.length, duration, fonts || '(any Google Fonts family)') });

  const errors: string[] = [];
  const t0 = Date.now();
  for (const model of MODELS) {
    // A função tem no máximo 60 s: não começa um modelo novo sem tempo para responder.
    const left = 55_000 - (Date.now() - t0);
    if (left < 12_000) break;
    let res: Response;
    try {
      res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 8192 },
        }),
        signal: AbortSignal.timeout(left),
      });
    } catch (e) {
      errors.push(`${model}: ${(e as Error).message}`);
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as GeminiResp;
    if (!res.ok) {
      errors.push(`${model}: ${res.status} ${body.error?.message ?? ''}`.slice(0, 200));
      if (res.status === 401 || res.status === 403) return errorResponse('bad_key', 'A chave do Gemini no servidor é inválida.', 502);
      continue; // 404 (modelo não existe), 429 (quota), 5xx → tenta o próximo modelo
    }
    const text = (body.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('');
    const m = text.indexOf('{');
    const z = text.lastIndexOf('}');
    if (m < 0 || z <= m) {
      errors.push(`${model}: resposta sem JSON`);
      continue;
    }
    try {
      return json({ analysis: JSON.parse(text.slice(m, z + 1)), model });
    } catch {
      errors.push(`${model}: JSON inválido`);
    }
  }
  const limited = errors.some((e) => / 429 /.test(e));
  return errorResponse(limited ? 'rate_limited' : 'upstream', limited ? 'Limite gratuito do Gemini atingido por hoje. Uso a análise local.' : `O Gemini não respondeu: ${errors.join(' | ')}`, limited ? 429 : 502);
}
