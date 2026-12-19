import type { CaptionStyle, Project } from '../types';
import { normalizeStyle } from '../captions/presets';

/** IndexedDB minimalista: projetos (metadados + palavras) e ficheiros de vídeo. */
const DB_NAME = 'legendar';
const DB_VERSION = 2;

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('projects')) d.createObjectStore('projects', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('files')) d.createObjectStore('files');
        if (!d.objectStoreNames.contains('styles')) d.createObjectStore('styles', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('fonts')) d.createObjectStore('fonts', { keyPath: 'family' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const t = d.transaction(store, mode);
        const s = t.objectStore(store);
        const r = fn(s);
        let result: T | undefined;
        if (r) r.onsuccess = () => (result = r.result);
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export const projectsDb = {
  async list(): Promise<Project[]> {
    const all = (await tx<Project[]>('projects', 'readonly', (s) => s.getAll() as IDBRequest<Project[]>)) ?? [];
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  },
  get: (id: string) => tx<Project>('projects', 'readonly', (s) => s.get(id) as IDBRequest<Project>),
  put: (p: Project) => tx('projects', 'readwrite', (s) => s.put(p)).then(() => undefined),
  async remove(id: string) {
    await tx('projects', 'readwrite', (s) => s.delete(id));
    await tx('files', 'readwrite', (s) => s.delete(id));
  },
  putFile: (id: string, file: Blob) => tx('files', 'readwrite', (s) => s.put(file, id)).then(() => undefined),
  getFile: (id: string) => tx<Blob>('files', 'readonly', (s) => s.get(id) as IDBRequest<Blob>),
};

export const stylesDb = {
  async list(): Promise<CaptionStyle[]> {
    const all = (await tx<CaptionStyle[]>('styles', 'readonly', (s) => s.getAll() as IDBRequest<CaptionStyle[]>)) ?? [];
    return all.map((s) => normalizeStyle(s)).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  },
  put: (st: CaptionStyle) => tx('styles', 'readwrite', (s) => s.put(st)).then(() => undefined),
  remove: (id: string) => tx('styles', 'readwrite', (s) => s.delete(id)).then(() => undefined),
};

export interface StoredFont {
  family: string;
  /** ficheiro OpenType gerado a partir do vídeo */
  data: ArrayBuffer;
  weight: number;
  italic: boolean;
  category: string;
  createdAt: number;
  /** fonte do Google usada para as letras que não apareceram no vídeo */
  fallback?: string;
  /** letras desenhadas a partir do vídeo */
  chars?: string;
}
export const fontsDb = {
  list: async () => (await tx<StoredFont[]>('fonts', 'readonly', (s) => s.getAll() as IDBRequest<StoredFont[]>)) ?? [],
  put: (f: StoredFont) => tx('fonts', 'readwrite', (s) => s.put(f)).then(() => undefined),
  remove: (family: string) => tx('fonts', 'readwrite', (s) => s.delete(family)).then(() => undefined),
};

/** Pede ao navegador para não apagar os dados quando houver pouco espaço. */
export function requestPersistence() {
  navigator.storage?.persist?.().catch(() => undefined);
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
