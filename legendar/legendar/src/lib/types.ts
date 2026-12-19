/** Uma palavra transcrita, com tempos em segundos. */
export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Força o início de um novo bloco de legenda nesta palavra. */
  breakBefore?: boolean;
}

export type HighlightMode = 'none' | 'color' | 'box' | 'karaoke';
export type PageAnimation = 'none' | 'pop' | 'fade' | 'slide' | 'bounce';
export type WordAnimation = 'none' | 'pop' | 'reveal';

export interface CaptionStyle {
  id: string;
  name: string;
  builtIn?: boolean;
  /** Data de criação (estilos do utilizador) */
  createdAt?: number;
  /** Miniatura (dataURL) do vídeo de referência, para estilos copiados */
  thumbnail?: string;

  fontFamily: string;
  fontWeight: number;
  italic: boolean;
  /** Tamanho da letra como fração da altura do vídeo (ex.: 0.05 = 5%) */
  fontSize: number;
  letterSpacing: number; // em em
  lineHeight: number; // múltiplo do tamanho
  uppercase: boolean;
  removePunctuation: boolean;

  textColor: string;
  /** Cor das palavras ainda não ditas (karaoke) */
  upcomingColor: string;

  strokeWidth: number; // fração do tamanho da letra (0 = sem contorno)
  strokeColor: string;

  shadowColor: string;
  shadowBlur: number; // fração do tamanho da letra
  shadowOffsetY: number; // fração do tamanho da letra
  shadowOpacity: number; // 0..1 (0 = sem sombra)

  highlightMode: HighlightMode;
  highlightColor: string; // cor da palavra ativa ou da caixa
  highlightTextColor: string; // cor do texto dentro da caixa
  activeScale: number; // escala da palavra ativa (1 = igual)

  lineBackground: boolean;
  lineBackgroundColor: string;
  lineBackgroundOpacity: number;

  maxWords: number;
  maxLines: number;
  /** Largura máxima da linha como fração da largura do vídeo */
  maxWidth: number;
  /** Centro vertical do bloco, 0 (topo) .. 1 (fundo) */
  positionY: number;

  pageAnimation: PageAnimation;
  wordAnimation: WordAnimation;
}

/** Um bloco de legenda que aparece no ecrã de uma vez. */
export interface CaptionPage {
  start: number;
  end: number;
  lines: PageWord[][];
}

export interface PageWord {
  word: Word;
  /** Texto final a desenhar (maiúsculas, sem pontuação, ...) */
  display: string;
  /** Posição x relativa ao centro da linha e largura, em px na altura de referência */
  x: number;
  width: number;
}

export interface VideoMeta {
  width: number;
  height: number;
  duration: number;
}

export interface Project {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  meta: VideoMeta;
  words: Word[];
  styleId: string;
  /** Ajustes ao estilo escolhido feitos só neste projeto */
  styleOverrides?: Partial<CaptionStyle>;
  language: string;
  thumbnail?: string;
}
