import { create } from 'zustand';
import type { CaptionStyle, Project } from '../types';
import { DEFAULT_STYLE_ID, PRESETS } from '../captions/presets';
import { projectsDb, stylesDb } from './db';
import { isExpired, KEEP_DAYS } from '../projects';
import type { Engine } from '../transcribe';
import type { LocalModel } from '../../workers/whisper.worker';

export type Screen = { name: 'home' } | { name: 'editor'; projectId: string } | { name: 'style-lab'; returnTo?: string };

export interface Settings {
  engine: Engine;
  language: string;
  localModel: LocalModel;
  exportQuality: '720' | '1080' | 'original';
}

const SETTINGS_KEY = 'legendar.settings';

function loadSettings(): Settings {
  const nav = (navigator.language || 'pt').slice(0, 2);
  const fallback: Settings = {
    engine: 'cloud',
    language: ['pt', 'en', 'es', 'fr', 'it', 'de', 'da'].includes(nav) ? nav : 'pt',
    localModel: 'base',
    exportQuality: '1080',
  };
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return fallback;
  }
}

// O telemóvel descarta separadores em segundo plano: ao voltar, reabre o vídeo em que se estava.
const SCREEN_KEY = 'legendar.screen';
function saveScreen(s: Screen) {
  const id = s.name === 'editor' ? s.projectId : s.name === 'style-lab' ? s.returnTo : undefined;
  try {
    if (id) sessionStorage.setItem(SCREEN_KEY, id);
    else sessionStorage.removeItem(SCREEN_KEY);
  } catch {
    /* armazenamento bloqueado */
  }
}
function loadScreen(): Screen {
  try {
    const id = sessionStorage.getItem(SCREEN_KEY);
    return id ? { name: 'editor', projectId: id } : { name: 'home' };
  } catch {
    return { name: 'home' };
  }
}

interface AppState {
  screen: Screen;
  settings: Settings;
  userStyles: CaptionStyle[];
  projects: Project[];
  /** Estilo escolhido por omissão para novos vídeos */
  defaultStyleId: string;
  toast: { id: number; text: string; tone: 'info' | 'error' | 'success' } | null;

  go: (s: Screen) => void;
  setSettings: (p: Partial<Settings>) => void;
  refresh: () => Promise<void>;
  saveStyle: (s: CaptionStyle) => Promise<void>;
  deleteStyle: (id: string) => Promise<void>;
  setDefaultStyle: (id: string) => void;
  notify: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const useApp = create<AppState>((set, get) => ({
  screen: loadScreen(),
  settings: loadSettings(),
  userStyles: [],
  projects: [],
  defaultStyleId: localStorage.getItem('legendar.defaultStyle') ?? DEFAULT_STYLE_ID,
  toast: null,

  go: (screen) => {
    set({ screen });
    saveScreen(screen);
    window.scrollTo({ top: 0 });
  },
  setSettings: (p) => {
    const settings = { ...get().settings, ...p };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    set({ settings });
  },
  refresh: async () => {
    const [userStyles, all] = await Promise.all([stylesDb.list(), projectsDb.list()]);
    // Limpeza automática: projetos sem edições há 30 dias (nunca o que está aberto agora).
    const sc = get().screen;
    const open = sc.name === 'editor' ? sc.projectId : sc.name === 'style-lab' ? sc.returnTo : undefined;
    const old = new Set(all.filter((p) => p.id !== open && isExpired(p)).map((p) => p.id));
    set({ userStyles, projects: all.filter((p) => !old.has(p.id)) });
    if (old.size) {
      await projectsDb.removeMany([...old]).catch(() => undefined);
      get().notify(old.size === 1 ? `1 vídeo com mais de ${KEEP_DAYS} dias foi apagado.` : `${old.size} vídeos com mais de ${KEEP_DAYS} dias foram apagados.`);
    }
  },
  saveStyle: async (s) => {
    await stylesDb.put(s);
    await get().refresh();
  },
  deleteStyle: async (id) => {
    await stylesDb.remove(id);
    if (get().defaultStyleId === id) get().setDefaultStyle(DEFAULT_STYLE_ID);
    await get().refresh();
  },
  setDefaultStyle: (id) => {
    localStorage.setItem('legendar.defaultStyle', id);
    set({ defaultStyleId: id });
  },
  notify: (text, tone = 'info') => {
    const id = Date.now();
    set({ toast: { id, text, tone } });
    setTimeout(() => {
      if (get().toast?.id === id) set({ toast: null });
    }, 4200);
  },
}));

export function allStyles(user: CaptionStyle[]): CaptionStyle[] {
  return [...user, ...PRESETS];
}

export function findStyle(user: CaptionStyle[], id: string): CaptionStyle {
  return user.find((s) => s.id === id) ?? PRESETS.find((s) => s.id === id) ?? PRESETS[0];
}
