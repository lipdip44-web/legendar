import type { Project } from './types';
import { projectsDb } from './store/db';
import { downloadBlob } from './captions/srt';

/** Os projetos são apagados sozinhos este número de dias depois da última edição. */
export const KEEP_DAYS = 30;
const DAY = 86_400_000;

export const isExpired = (p: Project, now = Date.now()) => now - p.updatedAt >= KEEP_DAYS * DAY;
export const daysLeft = (p: Project, now = Date.now()) => Math.max(1, Math.ceil((p.updatedAt + KEEP_DAYS * DAY - now) / DAY));

export interface DayGroup {
  key: string;
  /** "Hoje", "Ontem" ou o dia da semana */
  label: string;
  /** "23 de dezembro de 2026" */
  date: string;
  items: Project[];
}

const dayKey = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** Agrupa por dia em que o vídeo foi adicionado (hora local), do mais recente para o mais antigo. */
export function groupByDay(projects: Project[], now = Date.now()): DayGroup[] {
  const n = new Date(now);
  const today = dayKey(now);
  const yesterday = dayKey(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1).getTime());
  const groups = new Map<string, DayGroup>();
  for (const p of [...projects].sort((a, b) => b.createdAt - a.createdAt)) {
    const key = dayKey(p.createdAt);
    let g = groups.get(key);
    if (!g) {
      const d = new Date(p.createdAt);
      const week = d.toLocaleDateString('pt-PT', { weekday: 'long' });
      g = {
        key,
        label: key === today ? 'Hoje' : key === yesterday ? 'Ontem' : week.charAt(0).toUpperCase() + week.slice(1),
        date: d.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }),
        items: [],
      };
      groups.set(key, g);
    }
    g.items.push(p);
  }
  return [...groups.values()];
}

const EXT: Record<string, string> = { 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v' };

function originalName(p: Project, file: Blob, used: Set<string>): string {
  const own = file instanceof File ? /\.([a-z0-9]{2,4})$/i.exec(file.name)?.[1] : undefined;
  const ext = own ?? EXT[file.type] ?? 'mp4';
  const base = `${p.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'video'} original`;
  let name = `${base}.${ext}`;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}.${ext}`;
  used.add(name.toLowerCase());
  return name;
}

/**
 * Descarrega os ficheiros tal como foram enviados (sem legendas e sem recomprimir).
 * Devolve quantos foram descarregados.
 */
export async function downloadOriginals(projects: Project[], onProgress?: (done: number) => void): Promise<number> {
  const used = new Set<string>();
  let ok = 0;
  for (const [i, p] of projects.entries()) {
    const file = await projectsDb.getFile(p.id).catch(() => undefined);
    if (file) {
      // Pausa entre ficheiros: descargas em simultâneo são ignoradas pelos navegadores.
      if (ok > 0) await new Promise((r) => setTimeout(r, 700));
      downloadBlob(file, originalName(p, file, used));
      ok++;
    }
    onProgress?.(i + 1);
  }
  return ok;
}
