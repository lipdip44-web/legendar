let healthCache: Promise<{ cloud: boolean }> | null = null;

/** Pergunta ao servidor se os motores gratuitos na nuvem (Groq) estão configurados. */
export function cloudHealth(): Promise<{ cloud: boolean }> {
  if (!healthCache) {
    healthCache = fetch('/api/health')
      .then((r) => (r.ok ? (r.json() as Promise<{ cloud: boolean }>) : { cloud: false }))
      .catch(() => ({ cloud: false }));
  }
  return healthCache;
}
