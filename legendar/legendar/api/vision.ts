import { errorResponse, forwardGroqError, GROQ_BASE, groqKey, json, VISION_MODEL } from './_lib/groq.js';

const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 1_300_000; // ~1 MB de JPEG em base64

interface Body {
  images?: string[];
  fonts?: string[];
}

function systemPrompt(fonts: string[]): string {
  return [
    'You are a meticulous typographer analysing burned-in subtitles of short vertical videos (TikTok/Reels).',
    'You receive up to 3 frames from the SAME video. Analyse ONLY the spoken-word captions (ignore logos, usernames, UI, stickers, fixed titles, text in the scene).',
    'Many premium caption styles MIX TWO TYPEFACES: most words in a sans-serif and a few key words in a different face (often a large italic serif).',
    'Look closely at every word and decide if it uses the main face or a secondary "emphasis" face (different family/italic/size — not just a different color).',
    'Return ONE JSON object, no prose, with exactly these keys:',
    '{',
    '  "found": boolean,',
    '  "frames": [ {                           // one per input frame, same order',
    '     "hasCaption": boolean,',
    '     "box": [x0, y0, x1, y1],            // tight box around ALL caption lines, normalized 0..1',
    '     "lines": [string],                   // text exactly as displayed, one string per visual line. Wrap every word set in the EMPHASIS face in *asterisks*, e.g. "A *French* chef"',
    '     "highlightedWord": string | null     // word shown in a different COLOR/box as the word being spoken (karaoke), if any',
    '  } ],',
    '  "align": "center" | "left",             // how lines are aligned relative to each other',
    '  "fontCategory": "sans"|"condensed"|"display"|"rounded"|"serif"|"handwritten",   // MAIN face',
    `  "fontGuesses": [string, string, string], // MAIN face: 3 closest families ONLY from: ${fonts.join(', ')}`,
    '  "fontWeight": 400|500|600|700|800|900,',
    '  "italic": boolean,',
    '  "uppercase": boolean,                   // main text in ALL CAPS?',
    '  "textColor": "#RRGGBB",',
    '  "emphasis": { "present": boolean, "fontCategory": "serif"|"sans"|"condensed"|"display"|"handwritten", "fontGuesses": [string, string, string], "italic": boolean, "weight": 400|500|600|700|800|900, "sizeRatio": number, "color": "#RRGGBB" },',
    '                                          // sizeRatio = emphasis cap-height / main cap-height (e.g. 1.8)',
    '  "stroke": { "present": boolean, "color": "#RRGGBB", "thickness": "thin"|"medium"|"thick" },',
    '  "shadow": { "present": boolean, "color": "#RRGGBB", "soft": boolean },',
    '  "highlight": { "type": "none"|"color"|"box"|"scale", "color": "#RRGGBB", "textColorOnBox": "#RRGGBB" },',
    '  "lineBackground": { "present": boolean, "color": "#RRGGBB", "opacity": number },',
    '  "partialWords": boolean,                // do some frames show a phrase still being built word by word (faded/missing last words)?',
    '  "maxWordsVisible": number, "maxLines": number, "punctuation": boolean',
    '}',
    'Be exact with colors. If there are no burned-in captions, set found=false.',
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
    max_completion_tokens: 2500,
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
