import { errorResponse, forwardGroqError, GROQ_BASE, groqKey, json, VISION_MODEL } from './_lib/groq.js';

const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 1_300_000; // ~1 MB de JPEG em base64

interface Body {
  images?: string[];
  fonts?: string[];
}

function systemPrompt(fonts: string[]): string {
  return [
    'You are a precise visual analyst of short-form video subtitles (TikTok/Reels style burned-in captions).',
    'You receive up to 3 frames from the SAME vertical video. Analyse ONLY the spoken-word caption text overlaid on the video',
    '(ignore logos, usernames, UI, titles that stay fixed, stickers and text that is part of the scene).',
    'Return a single JSON object, no prose, with exactly these keys:',
    '{',
    '  "found": boolean,                       // true if burned-in spoken captions are visible in at least one frame',
    '  "frames": [ {                            // one entry per input frame, same order',
    '     "hasCaption": boolean,',
    '     "box": [x0, y0, x1, y1],             // tight box around ALL caption text lines, normalized 0..1 of frame width/height',
    '     "lines": [string],                    // caption text exactly as displayed, one string per visual line (keep case)',
    '     "highlightedWord": string | null      // the word rendered differently (other color, box, bigger), if any',
    '  } ],',
    '  "fontCategory": "sans"|"condensed"|"display"|"rounded"|"serif"|"handwritten",',
    `  "fontGuesses": [string, string, string], // the 3 closest families, chosen ONLY from: ${fonts.join(', ')}`,
    '  "fontWeight": 400|500|600|700|800|900,',
    '  "uppercase": boolean,                    // true if captions are written in ALL CAPS',
    '  "italic": boolean,',
    '  "textColor": "#RRGGBB",                  // main fill color of non-highlighted words',
    '  "stroke": { "present": boolean, "color": "#RRGGBB", "thickness": "thin"|"medium"|"thick" },',
    '  "shadow": { "present": boolean, "color": "#RRGGBB", "soft": boolean },',
    '  "highlight": { "type": "none"|"color"|"box"|"scale", "color": "#RRGGBB", "textColorOnBox": "#RRGGBB" },',
    '  "lineBackground": { "present": boolean, "color": "#RRGGBB", "opacity": number }, // a box behind whole lines',
    '  "maxWordsVisible": number,               // most words visible at once in any frame',
    '  "maxLines": number,',
    '  "punctuation": boolean,                  // are commas/periods shown?',
    '  "emojis": boolean',
    '}',
    'Be exact with colors (sample the actual pixels mentally, e.g. pure yellow #FFE500 vs orange). If no captions, set found=false.',
  ].join('\n');
}

export async function POST(request: Request): Promise<Response> {
  const key = groqKey();
  if (!key) return errorResponse('no_cloud', 'A análise automática não está configurada (falta GROQ_API_KEY).', 501);

  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return errorResponse('bad_request', 'Pedido inválido.', 400);
  }
  const images = (body.images ?? []).filter((s) => typeof s === 'string' && s.startsWith('data:image/'));
  if (images.length === 0 || images.length > MAX_IMAGES) return errorResponse('bad_request', 'Envia de 1 a 3 imagens.', 400);
  if (images.some((s) => s.length > MAX_IMAGE_CHARS)) return errorResponse('too_large', 'Imagem demasiado grande.', 413);
  const fonts = (body.fonts ?? []).filter((f) => typeof f === 'string').slice(0, 60);

  const payload = {
    model: VISION_MODEL,
    temperature: 0.1,
    max_completion_tokens: 1500,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt(fonts) },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Analyse the captions in these ${images.length} frame(s). Reply with JSON only.` },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ],
      },
    ],
  };

  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return errorResponse('network', 'Não foi possível contactar o Groq.', 502);
  }
  if (!res.ok) return forwardGroqError(res);

  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = (data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
  try {
    // Alguns modelos embrulham o JSON em ```json ... ``` ou acrescentam raciocínio; extrai o objeto.
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    const parsed = JSON.parse(content.slice(start, end + 1));
    return json({ analysis: parsed });
  } catch {
    return errorResponse('bad_output', 'O modelo de visão devolveu uma resposta inválida.', 502);
  }
}
