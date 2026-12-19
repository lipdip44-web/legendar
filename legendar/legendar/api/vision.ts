import { errorResponse, forwardGroqError, GROQ_BASE, groqKey, json, VISION_MODEL } from './_lib/groq.js';

const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 1_300_000; // ~1 MB de JPEG em base64

interface Body {
  images?: string[];
  /** Quantos frames vêm lado a lado na imagem (tira horizontal) */
  frames?: number;
  fonts?: string[];
}

// Prompt curto: o plano gratuito do Groq limita os tokens por minuto (cada imagem ≈ 2000).
function systemPrompt(fonts: string[], frames: number): string {
  return [
    `You analyse burned-in spoken captions of a vertical video. The image is a strip of ${frames} frames side by side (left to right), all from the same video.`,
    'Ignore logos, usernames, UI and text that is part of the scene. Styles often mix 2 typefaces: a main face and an EMPHASIS face (e.g. large italic serif) for key words.',
    'Reply ONLY with JSON:',
    '{"found":bool,"frames":[{"hasCaption":bool,"box":[x0,y0,x1,y1],"lines":[str],"highlightedWord":str|null}],',
    '"align":"center"|"left","fontCategory":"sans"|"condensed"|"display"|"rounded"|"serif"|"handwritten"|"mono","fontGuesses":[str,str,str],"fontWeight":int,"italic":bool,"uppercase":bool,"textColor":"#RRGGBB",',
    '"emphasis":{"present":bool,"fontCategory":str,"fontGuesses":[str,str,str],"italic":bool,"sizeRatio":num,"color":"#RRGGBB"},',
    '"stroke":{"present":bool,"color":"#RRGGBB","thickness":"thin"|"medium"|"thick"},"shadow":{"present":bool,"soft":bool},',
    '"highlight":{"type":"none"|"color"|"box"|"scale","color":"#RRGGBB","textColorOnBox":"#RRGGBB"},"lineBackground":{"present":bool,"color":"#RRGGBB","opacity":num},',
    '"partialWords":bool,"maxWordsVisible":int,"maxLines":int,"punctuation":bool}',
    'frames: one entry per frame, in order; box normalized 0..1 INSIDE that frame; lines = text exactly as displayed per visual line, wrap words in the emphasis face in *asterisks*.',
    `fontGuesses only from: ${fonts.join(', ')}. sizeRatio = emphasis cap height / main cap height. highlightedWord = word in a different COLOR/box (karaoke).`,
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
  const frames = Math.min(6, Math.max(1, Number(body.frames) || images.length));
  if (images.some((s) => s.length > MAX_IMAGE_CHARS)) return errorResponse('too_large', 'Imagem demasiado grande.', 413);
  const fonts = (body.fonts ?? []).filter((f) => typeof f === 'string').slice(0, 60);

  const payload = {
    model: VISION_MODEL,
    temperature: 0.1,
    max_completion_tokens: 1100,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: systemPrompt(fonts, frames) },
      {
        role: 'user',
        content: [
          { type: 'text', text: `Analyse the captions in the ${frames} frame(s). JSON only.` },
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
