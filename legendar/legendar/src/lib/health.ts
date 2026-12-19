export interface Health {
  /** Groq (transcrição grátis) configurado */
  cloud: boolean;
  /** Google Gemini (análise de vídeo grátis) configurado */
  gemini?: boolean;
}
let healthCache: Promise<Health> | null = null;

/** Pergunta ao servidor que motores gratuitos na nuvem estão configurados. */
export function cloudHealth(): Promise<Health> {
  if (!healthCache) {
    healthCache = fetch('/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : { cloud: false }))
      .catch(() => ({ cloud: false }));
  }
  return healthCache;
}
