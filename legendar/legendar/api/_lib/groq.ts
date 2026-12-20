/** Utilitários partilhados pelas funções serverless que falam com o Groq (plano gratuito). */

export const GROQ_BASE = (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, '');
export const STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo';
export const VISION_MODEL = process.env.GROQ_VISION_MODEL || 'qwen/qwen3.8-27b';
export const TEXT_MODEL = process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-120b';

export function groqKey(): string | null {
  const k = process.env.GROQ_API_KEY;
  return k && k.trim() ? k.trim() : null;
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export function errorResponse(code: string, message: string, status: number, extra: Record<string, string> = {}): Response {
  return json({ error: { code, message } }, status, extra);
}

/** Converte uma resposta de erro do Groq numa resposta clara para o cliente. */
export async function forwardGroqError(res: Response): Promise<Response> {
  let detail = '';
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    detail = body?.error?.message ?? '';
  } catch {
    /* corpo não-JSON */
  }
  if (res.status === 429) {
    const retry = res.headers.get('retry-after') ?? '60';
    return errorResponse('rate_limited', 'Limite gratuito do Groq atingido. Tenta daqui a pouco ou usa o modo local.', 429, {
      'retry-after': retry,
    });
  }
  if (res.status === 401 || res.status === 403) {
    return errorResponse('bad_key', 'A chave do Groq no servidor é inválida.', 502);
  }
  return errorResponse('upstream', detail || `O Groq respondeu com o erro ${res.status}.`, 502);
}

export function geminiKey(): string | null {
  const k = process.env.GEMINI_API_KEY;
  return k && k.trim() ? k.trim() : null;
}

/**
 * Só aceita pedidos vindos do próprio site (o navegador envia sempre a origem nos POST).
 * Não é uma barreira perfeita, mas impede outros sites de gastarem a quota grátis.
 */
export function foreignOrigin(request: Request): Response | null {
  const origin = request.headers.get('origin');
  if (!origin) return null;
  let host = '';
  try {
    host = new URL(origin).host;
  } catch {
    return errorResponse('forbidden', 'Origem inválida.', 403);
  }
  const own = request.headers.get('x-forwarded-host') || request.headers.get('host') || '';
  const ok = host === own || /^localhost(:\d+)?$/.test(host) || /^127\.0\.0\.1(:\d+)?$/.test(host) || /^legendar[\w-]*\.vercel\.app$/.test(host);
  return ok ? null : errorResponse('forbidden', 'Pedido de outro site.', 403);
}
