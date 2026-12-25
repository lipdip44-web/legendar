/** Uma palavra transcrita, com tempos em segundos. */
export interface Word {
  id: string;
  text: string;
  start: number;
  end: number;
  /** Força o início de um novo bloco de legenda nesta palavra. */
  breakBefore?: boolean;
  /** Fica no mesmo bloco da palavra anterior (blocos juntados ou reescritos à mão). */
  joinBefore?: boolean;
  /** Palavra-chave (fonte de destaque). undefined = decidido automaticamente. */
  emphasis?: boolean;
}

export type HighlightMode = 'none' | 'color' | 'box' | 'karaoke';
export type PageAnimation = 'none' | 'pop' | 'fade' | 'slide' | 'bounce';
export type WordAnimation = 'none' | 'reveal' | 'fade' | 'rise' | 'pop';
export type TextAlign = 'center' | 'left';
export type LineFit = 'wrap' | 'shrink';
export type EmphasisMode = 'none' | 'auto';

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
  shadowOffsetX?: number; // fração do tamanho da letra (sombra para o lado)
  shadowOpacity: number; // 0..1 (0 = sem sombra)
  /** Halo suave à volta das letras (0 = desligado): clareia fundos escuros e escurece fundos claros */
  glowOpacity: number;
  glowColor: string;
  glowBlur: number; // fração do tamanho da letra
  /** O brilho só nas palavras-chave (como nos vídeos de referência) ou em todas */
  glowOnlyEmphasis?: boolean;

  highlightMode: HighlightMode;
  highlightColor: string; // cor da palavra ativa ou da caixa
  highlightTextColor: string; // cor do texto dentro da caixa
  activeScale: number; // escala da palavra ativa (1 = igual)

  lineBackground: boolean;
  lineBackgroundColor: string;
  lineBackgroundOpacity: number;

  /** Palavras-chave numa segunda fonte (ex.: serifada itálica maior) */
  emphasisMode: EmphasisMode;
  emphasisFontFamily: string;
  emphasisFontWeight: number;
  emphasisItalic: boolean;
  /** Tamanho da palavra-chave em relação ao texto normal */
  emphasisScale: number;
  emphasisColor: string;
  emphasisLetterSpacing: number; // em em
  /** Uma palavra-chave a cada N palavras (aproximado) */
  emphasisEvery: number;

  textAlign: TextAlign;
  /** wrap = parte as linhas pela largura; shrink = linhas por frases curtas, reduzidas para caber */
  lineFit: LineFit;
  /** Máximo de palavras por linha (modo shrink) */
  wordsPerLine: number;
  maxWords: number;
  maxLines: number;
  /** Largura máxima da linha como fração da largura do vídeo */
  maxWidth: number;
  /** Centro vertical do bloco, 0 (topo) .. 1 (fundo) */
  positionY: number;
  /** A que ponto do bloco se refere positionY: centro (por omissão), topo ou base */
  anchorY?: 'center' | 'top' | 'bottom';
  /** Centro horizontal do bloco, 0 (esquerda) .. 1 (direita) */
  positionX: number;

  pageAnimation: PageAnimation;
  wordAnimation: WordAnimation;
}

/** Um bloco de legenda que aparece no ecrã de uma vez. */
export interface CaptionPage {
  start: number;
  end: number;
  lines: PageWord[][];
  /** Geometria (px do vídeo), relativa ao topo do bloco */
  lineWidths: number[];
  /** Escala de cada linha (modo shrink: linhas longas ficam mais pequenas) */
  lineScales: number[];
  baselines: number[];
  blockWidth: number;
  blockHeight: number;
}

export interface PageWord {
  word: Word;
  /** Texto final a desenhar (maiúsculas, sem pontuação, ...) */
  display: string;
  /** Posição x relativa ao início da linha e largura, em px do vídeo */
  x: number;
  width: number;
  emphasis: boolean;
  /** Fonte CSS completa usada nesta palavra */
  font: string;
  sizePx: number;
  letterSpacingPx: number;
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
