/**
 * Lista compacta das fontes grátis do Fontshare (Indian Type Foundry, ~100 famílias,
 * uso pessoal e comercial grátis). Só metadados: os ficheiros das fontes são carregados
 * pelo navegador diretamente do CDN do Fontshare, tal como em qualquer site.
 * Fica em cache na Vercel durante um dia.
 */
const BASE = process.env.FONTSHARE_BASE_URL || 'https://api.fontshare.com';
const CAT: Record<string, string> = { sans: 's', serif: 'r', slab: 'r', display: 'd', handwritten: 'h', script: 'h', mono: 'm', monospace: 'm' };

interface FsStyle {
  is_italic?: boolean;
  is_variable?: boolean;
  weight?: { number?: number; weight?: number };
}
interface FsFont {
  name?: string;
  slug?: string;
  category?: string;
  script?: string;
  styles?: FsStyle[];
}

export async function GET(): Promise<Response> {
  try {
    const fonts: [string, string, string, number[], number[]][] = [];
    for (let offset = 0, page = 0; page < 10; page++) {
      const r = await fetch(`${BASE}/v2/fonts?offset=${offset}&limit=100`, { headers: { accept: 'application/json' } });
      if (!r.ok) throw new Error(`Fontshare ${r.status}`);
      const j = (await r.json()) as { fonts?: FsFont[]; has_more?: boolean };
      const list = j.fonts ?? [];
      for (const f of list) {
        if (!f.name || !f.slug || (f.script && f.script !== 'latin')) continue;
        const cat = CAT[(f.category ?? '').split(',')[0].trim().toLowerCase()] ?? 'd';
        const w = new Set<number>();
        const i = new Set<number>();
        for (const s of f.styles ?? []) {
          const n = s.weight?.number ?? s.weight?.weight ?? 0;
          if (s.is_variable || !n) continue;
          (s.is_italic ? i : w).add(n);
        }
        if (!w.size && !i.size) continue;
        fonts.push([f.name, cat, f.slug, [...w].sort((a, b) => a - b), [...i].sort((a, b) => a - b)]);
      }
      offset += list.length;
      if (!j.has_more || !list.length) break;
    }
    fonts.sort((a, b) => a[0].localeCompare(b[0]));
    return new Response(JSON.stringify({ v: 1, fonts }), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800',
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ v: 1, fonts: [], error: String((e as Error).message || e) }), {
      status: 502,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
}
