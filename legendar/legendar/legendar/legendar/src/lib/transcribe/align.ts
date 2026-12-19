/**
 * O Whisper do Groq devolve as palavras com tempos mas sem pontuação, e o texto
 * completo com pontuação. Aqui alinhamos os dois para recuperar vírgulas, pontos
 * e maiúsculas, que ajudam a dividir bem as legendas.
 */
export interface RawWord {
  text: string;
  start: number;
  end: number;
}

export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function restorePunctuation(words: RawWord[], fullText: string): RawWord[] {
  const tokens = fullText.split(/\s+/).filter(Boolean);
  if (!tokens.length) return words;
  const tnorm = tokens.map(norm);
  let ti = 0;
  return words.map((w) => {
    const wn = norm(w.text);
    if (!wn) return w;
    // Procura o token correspondente numa janela curta à frente.
    for (let k = 0; k < 4 && ti + k < tokens.length; k++) {
      if (tnorm[ti + k] === wn) {
        const tok = tokens[ti + k];
        ti = ti + k + 1;
        return { ...w, text: tok };
      }
    }
    // Palavra composta: o token pode juntar duas palavras ("e-mail" vs "e", "mail"); não avança.
    return w;
  });
}

/** Junta palavras de troços de áudio sobrepostos, sem duplicar a zona de sobreposição. */
export function mergeChunks(parts: { words: RawWord[]; offset: number; end: number; last: boolean }[]): RawWord[] {
  const out: RawWord[] = [];
  for (const p of parts) {
    for (const w of p.words) {
      const start = w.start + p.offset;
      const end = w.end + p.offset;
      if (!p.last && start >= p.end) continue;
      if (out.length && start < out[out.length - 1].start + 0.01) continue;
      out.push({ text: w.text, start, end });
    }
  }
  return out;
}

/** Limpa tempos inválidos e garante ordem e não sobreposição. */
export function sanitize(words: RawWord[]): RawWord[] {
  const clean = words
    .filter((w) => w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end))
    .sort((a, b) => a.start - b.start);
  for (let i = 0; i < clean.length; i++) {
    const w = clean[i];
    if (w.end < w.start) w.end = w.start;
    const next = clean[i + 1];
    if (next && w.end > next.start) w.end = Math.max(w.start, next.start);
    if (w.end - w.start < 0.04) w.end = next ? Math.min(w.start + 0.12, Math.max(next.start, w.start + 0.04)) : w.start + 0.25;
  }
  return clean;
}
