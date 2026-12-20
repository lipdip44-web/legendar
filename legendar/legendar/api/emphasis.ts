import { errorResponse, forwardGroqError, GROQ_BASE, groqKey, json, TEXT_MODEL } from './_lib/groq.js';
import { foreignOrigin } from './_lib/groq.js';

const MAX_WORDS = 1500;

interface Body {
  words?: string[];
  language?: string;
  every?: number;
}

const SYSTEM = [
  'You are a senior short-form video editor (Instagram Reels / TikTok, premium "editorial" caption style).',
  'In this style most words are a clean sans-serif, and a few KEY WORDS are set in a large italic serif to add rhythm and meaning.',
  'Pick the key words like a human editor would:',
  '- the most meaningful, visual or emotional word of each short phrase: concrete nouns (lemon, eggs, oven), strong verbs (boil, squeeze, bake),',
  '  vivid adjectives (warm, crispy), names/places (French), units after numbers (degrees, cups), or the word that carries the punchline;',
  '- roughly one key word every N words (N is given), at most one per short phrase, NEVER two adjacent words;',
  '- NEVER function words (articles, prepositions, pronouns, auxiliaries, conjunctions) and never filler words;',
  '- prefer words of 4+ letters; skip a phrase if nothing in it deserves emphasis.',
  'Answer ONLY with JSON: {"indices": [<0-based word indices>]}.',
].join('\n');

export async function POST(request: Request): Promise<Response> {
  const blocked = foreignOrigin(request);
  if (blocked) return blocked;
  const key = groqKey();
  if (!key) return errorResponse('no_cloud', 'IA não configurada.', 501);
  let body: Body;
  try {
    body = (await request.json()) as Body;
  } catch {
    return errorResponse('bad_request', 'Pedido inválido.', 400);
  }
  const words = (body.words ?? []).filter((w) => typeof w === 'string').slice(0, MAX_WORDS);
  if (!words.length) return errorResponse('bad_request', 'Sem palavras.', 400);
  const every = Math.min(8, Math.max(2, Number(body.every) || 3));
  const numbered = words.map((w, i) => `${i}:${w}`).join(' ');

  let res: Response;
  try {
    res = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: TEXT_MODEL,
        temperature: 0.2,
        max_completion_tokens: 2000,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `Language: ${body.language ?? 'auto'}. N = ${every}.\nWords (index:word):\n${numbered}` },
        ],
      }),
    });
  } catch {
    return errorResponse('network', 'Não foi possível contactar o Groq.', 502);
  }
  if (!res.ok) return forwardGroqError(res);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const content = (data.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');
  try {
    const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as { indices?: unknown[] };
    const indices = (parsed.indices ?? []).map(Number).filter((i) => Number.isInteger(i) && i >= 0 && i < words.length);
    return json({ indices: [...new Set(indices)].sort((a, b) => a - b) });
  } catch {
    return errorResponse('bad_output', 'Resposta inválida da IA.', 502);
  }
}
