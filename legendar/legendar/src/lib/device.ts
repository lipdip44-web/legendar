import { useEffect, useRef, useState, type RefObject } from 'react';

/** Telemóvel ou tablet ao alto, e telemóvel deitado. Tem de ser igual às @media de mobile.css. */
export const MOBILE = '(max-width: 900px), (max-height: 500px) and (pointer: coarse)';
export const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
/** iPhone/iPad (o iPadOS apresenta-se como Mac com ecrã tátil). */
export const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}
export const useMobile = () => useMedia(MOBILE);

/**
 * Altura realmente visível (sem o teclado nem as barras do navegador), em --app-h/--app-top.
 * data-kb no <html> indica que se está a escrever num painel do editor.
 */
export function useAppViewport() {
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const size = () => {
      if (!vv || vv.scale > 1.05) return;
      root.style.setProperty('--app-h', `${Math.round(vv.height)}px`);
      root.style.setProperty('--app-top', `${Math.round(vv.offsetTop)}px`);
    };
    const focus = () => {
      const el = document.activeElement as HTMLElement | null;
      const typing = !!el?.matches('.med-sheet input:not([type=range]):not([type=color]):not([readonly]), .med-sheet textarea');
      root.toggleAttribute('data-kb', typing && isTouch());
    };
    const later = () => window.setTimeout(focus, 0);
    size();
    vv?.addEventListener('resize', size);
    vv?.addEventListener('scroll', size);
    window.addEventListener('focusin', focus);
    window.addEventListener('focusout', later);
    return () => {
      vv?.removeEventListener('resize', size);
      vv?.removeEventListener('scroll', size);
      window.removeEventListener('focusin', focus);
      window.removeEventListener('focusout', later);
      root.removeAttribute('data-kb');
    };
  }, []);
}

/** Trabalho demorado: não deixa o ecrã apagar-se (no telemóvel parava tudo) e avisa antes de fechar o separador. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let alive = true;
    const ask = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const l = await navigator.wakeLock.request('screen');
        if (alive) lock = l;
        else void l.release();
      } catch {
        /* bateria fraca ou sem permissão: segue sem isto */
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      alive = false;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [active]);
}

// ---------- Botão "voltar" do telemóvel/navegador ----------
// Enquanto houver algo para fechar (painel, janela, editor), existe uma entrada extra no
// histórico. "Voltar" consome-a e fecha só a camada de cima, em vez de sair do site.
type Layer = { close: () => void };
const layers: Layer[] = [];
let guard = false;
let skip = 0;
let timer = 0;

function settle() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    if (skip) return; // há um "voltar" nosso a caminho: o popstate chama isto outra vez
    if (layers.length && !guard) {
      history.pushState({ legendar: 1 }, '');
      guard = true;
    } else if (!layers.length && guard) {
      guard = false;
      skip++;
      history.back();
    }
  }, 30);
}
if (typeof window !== 'undefined') {
  guard = !!(history.state as { legendar?: number } | null)?.legendar;
  window.addEventListener('popstate', () => {
    if (skip) skip--;
    else {
      guard = false;
      layers[layers.length - 1]?.close();
    }
    settle();
  });
}

export function useBack(close: () => void, active = true) {
  const fn = useRef(close);
  fn.current = close;
  useEffect(() => {
    if (!active) return;
    const layer: Layer = { close: () => fn.current() };
    layers.push(layer);
    settle();
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      settle();
    };
  }, [active]);
}

/** Arrastar a pega de uma janela para baixo fecha-a. Devolve os eventos para a pega. */
export function useDragToClose(sheet: RefObject<HTMLElement | null>, onClose?: () => void) {
  const from = useRef<{ y: number; t: number } | null>(null);
  const reset = (animate: boolean) => {
    const el = sheet.current;
    if (!el) return;
    el.style.transition = animate ? 'transform 0.2s' : '';
    el.style.transform = '';
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (!onClose) return;
      from.current = { y: e.clientY, t: e.timeStamp };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!from.current || !sheet.current) return;
      sheet.current.style.animation = 'none';
      sheet.current.style.transition = 'none';
      sheet.current.style.transform = `translateY(${Math.max(0, e.clientY - from.current.y)}px)`;
    },
    onPointerUp: (e: React.PointerEvent) => {
      const f = from.current;
      from.current = null;
      if (!f) return;
      const dy = e.clientY - f.y;
      if (dy > 110 || (dy > 30 && dy / Math.max(1, e.timeStamp - f.t) > 0.5)) onClose?.();
      else reset(true);
    },
    onPointerCancel: () => {
      from.current = null;
      reset(true);
    },
  };
}
