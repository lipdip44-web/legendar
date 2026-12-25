import { useState } from 'react';
import type { CaptionStyle } from '../lib/types';
import { FONT_CATALOG, findFont, hasItalic, nearestWeight } from '../lib/captions/fontCatalog';
import { ColorField, Field, Group, Segmented, Slider, Switch } from './ui';
import { IconSparkle } from './icons';
import { FontBrowser } from './FontBrowser';

type Patch = (p: Partial<CaptionStyle>) => void;
export type ControlsTab = 'text' | 'emphasis' | 'animation' | 'layout';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const WEIGHT_NAMES: Record<number, string> = { 300: 'Leve', 400: 'Normal', 500: 'Média', 600: 'Seminegrito', 700: 'Negrito', 800: 'Extra', 900: 'Black' };

function FontPicker({ family, weight, italic, onChange, label }: { family: string; weight: number; italic: boolean; onChange: (p: { family: string; weight: number; italic: boolean }) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const def = findFont(family) ?? { ...FONT_CATALOG[0], family };
  const weights = italic && def.italics.length ? def.italics : def.weights;
  return (
    <>
      <Field label="Fonte">
        <button type="button" className="select font-btn" aria-label={label} onClick={() => setOpen(true)} style={{ fontFamily: `"${def.family}", system-ui`, fontWeight: weight, fontStyle: italic ? 'italic' : 'normal' }}>
          {def.family}
        </button>
        {open && (
          <FontBrowser
            current={def.family}
            onClose={() => setOpen(false)}
            onPick={(nd) => {
              const it = italic && hasItalic(nd);
              setOpen(false);
              onChange({ family: nd.family, weight: nearestWeight(nd, weight, it), italic: it });
            }}
          />
        )}
      </Field>
      {weights.length > 1 && (
        <Field label="Espessura">
          {weights.length <= 3 ? (
            <Segmented label="Espessura" value={nearestWeight(def, weight, italic)} options={weights.map((w) => ({ value: w, label: WEIGHT_NAMES[w] ?? String(w) }))} onChange={(w) => onChange({ family: def.family, weight: w, italic })} />
          ) : (
            <select className="select" aria-label="Espessura" value={nearestWeight(def, weight, italic)} onChange={(e) => onChange({ family: def.family, weight: Number(e.target.value), italic })}>
              {weights.map((w) => (
                <option key={w} value={w}>
                  {WEIGHT_NAMES[w] ?? w} · {w}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <Field label="Itálico">
        <Switch label="Itálico" checked={italic} onChange={(v) => onChange({ family: def.family, weight: nearestWeight(def, weight, v), italic: v })} />
      </Field>
    </>
  );
}

export function StyleControls({
  style,
  onChange,
  onAiEmphasis,
  aiBusy,
  only,
  onAnimate,
}: {
  style: CaptionStyle;
  onChange: Patch;
  onAiEmphasis?: () => void;
  aiBusy?: boolean;
  /** No telemóvel a barra de ferramentas escolhe o separador. */
  only?: ControlsTab;
  /** Toca o bloco atual para se ver a animação escolhida. */
  onAnimate?: () => void;
}) {
  const [own, setTab] = useState<ControlsTab>('text');
  const tab = only ?? own;
  const animate: Patch = (p) => {
    onChange(p);
    onAnimate?.();
  };
  return (
    <div>
      {!only && <div className="subtabs" role="tablist" style={{ margin: '-14px -14px 10px' }}>
        {(
          [
            ['text', 'Texto'],
            ['emphasis', 'Palavras-chave'],
            ['animation', 'Animação'],
            ['layout', 'Posição'],
          ] as [ControlsTab, string][]
        ).map(([k, l]) => (
          <button key={k} className="subtab" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>}

      {tab === 'text' && (
        <>
          <Group title="Fonte">
            <FontPicker label="Fonte do texto" family={style.fontFamily} weight={style.fontWeight} italic={style.italic} onChange={(f) => onChange({ fontFamily: f.family, fontWeight: f.weight, italic: f.italic })} />
            <Field label="Tamanho">
              <Slider label="Tamanho" value={style.fontSize} min={0.02} max={0.11} step={0.001} format={(v) => (v * 100).toFixed(1)} onChange={(v) => onChange({ fontSize: v })} />
            </Field>
            <Field label="Espaçamento">
              <Slider label="Espaçamento entre letras" value={style.letterSpacing} min={-0.08} max={0.15} step={0.005} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ letterSpacing: v })} />
            </Field>
            <Field label="Entrelinha">
              <Slider label="Entrelinha" value={style.lineHeight} min={0.85} max={1.8} step={0.01} format={(v) => v.toFixed(2)} onChange={(v) => onChange({ lineHeight: v })} />
            </Field>
            <Field label="Maiúsculas">
              <Switch label="Maiúsculas" checked={style.uppercase} onChange={(v) => onChange({ uppercase: v })} />
            </Field>
            <Field label="Pontuação">
              <Switch label="Mostrar pontuação" checked={!style.removePunctuation} onChange={(v) => onChange({ removePunctuation: !v })} />
            </Field>
          </Group>
          <Group title="Cor e contorno">
            <Field label="Texto">
              <ColorField label="Cor do texto" value={style.textColor} onChange={(v) => onChange({ textColor: v })} />
            </Field>
            <Field label="Contorno">
              <Slider label="Espessura do contorno" value={style.strokeWidth} min={0} max={0.32} step={0.005} format={(v) => (v === 0 ? 'Não' : (v * 100).toFixed(0))} onChange={(v) => onChange({ strokeWidth: v })} />
            </Field>
            {style.strokeWidth > 0 && (
              <Field label="Cor contorno">
                <ColorField label="Cor do contorno" value={style.strokeColor} onChange={(v) => onChange({ strokeColor: v })} />
              </Field>
            )}
            <Field label="Sombra">
              <Slider label="Intensidade da sombra" value={style.shadowOpacity} min={0} max={1.5} step={0.05} format={(v) => (v === 0 ? 'Não' : pct(v))} onChange={(v) => onChange({ shadowOpacity: v })} />
            </Field>
            {style.shadowOpacity > 0 && (
              <>
                <Field label="Cor sombra">
                  <ColorField label="Cor da sombra" value={style.shadowColor} onChange={(v) => onChange({ shadowColor: v })} />
                </Field>
                <Field label="Suavidade">
                  <Slider label="Suavidade da sombra" value={style.shadowBlur} min={0} max={1.6} step={0.01} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ shadowBlur: v })} />
                </Field>
                <Field label="Para baixo">
                  <Slider label="Deslocamento vertical da sombra" value={style.shadowOffsetY} min={-0.2} max={0.3} step={0.005} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ shadowOffsetY: v })} />
                </Field>
                <Field label="Para o lado">
                  <Slider label="Deslocamento lateral da sombra" value={style.shadowOffsetX ?? 0} min={-0.2} max={0.3} step={0.005} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ shadowOffsetX: v })} />
                </Field>
              </>
            )}
            <Field label="Neon suave">
              <Switch
                label="Brilho suave à volta das letras"
                checked={(style.glowOpacity ?? 0) > 0.01}
                onChange={(v) =>
                  onChange(
                    v
                      ? // Valores medidos nos vídeos de referência do estilo Editorial.
                        { glowOpacity: 0.55, glowColor: style.glowColor || '#a2a2a2', glowBlur: style.glowBlur || 0.42, glowOnlyEmphasis: style.glowOnlyEmphasis ?? true }
                      : { glowOpacity: 0 },
                  )
                }
              />
            </Field>
            {(style.glowOpacity ?? 0) > 0.01 && (
              <>
                <Field label="Onde">
                  <Segmented
                    label="Onde aplicar o brilho"
                    value={style.glowOnlyEmphasis ? 'emph' : 'all'}
                    options={[
                      { value: 'emph', label: 'Palavras-chave' },
                      { value: 'all', label: 'Todas' },
                    ]}
                    onChange={(v) => onChange({ glowOnlyEmphasis: v === 'emph' })}
                  />
                </Field>
                <Field label="Intensidade">
                  <Slider label="Intensidade do brilho" value={style.glowOpacity} min={0.1} max={1} step={0.05} format={pct} onChange={(v) => onChange({ glowOpacity: v })} />
                </Field>
                <Field label="Tamanho">
                  <Slider label="Tamanho do brilho" value={style.glowBlur} min={0.1} max={1.2} step={0.01} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ glowBlur: v })} />
                </Field>
                <Field label="Cor brilho">
                  <ColorField label="Cor do brilho" value={style.glowColor} onChange={(v) => onChange({ glowColor: v })} />
                </Field>
              </>
            )}
            <Field label="Fundo">
              <Switch label="Caixa atrás da linha" checked={style.lineBackground} onChange={(v) => onChange({ lineBackground: v })} />
            </Field>
            {style.lineBackground && (
              <>
                <Field label="Cor fundo">
                  <ColorField label="Cor do fundo" value={style.lineBackgroundColor} onChange={(v) => onChange({ lineBackgroundColor: v })} />
                </Field>
                <Field label="Opacidade">
                  <Slider label="Opacidade do fundo" value={style.lineBackgroundOpacity} min={0.1} max={1} step={0.05} format={pct} onChange={(v) => onChange({ lineBackgroundOpacity: v })} />
                </Field>
              </>
            )}
          </Group>
          <Group title="Palavra a ser dita">
            <Segmented
              label="Destaque da palavra ativa"
              value={style.highlightMode}
              options={[
                { value: 'none', label: 'Nada' },
                { value: 'color', label: 'Cor' },
                { value: 'box', label: 'Caixa' },
                { value: 'karaoke', label: 'Karaoke' },
              ]}
              onChange={(v) => onChange({ highlightMode: v })}
            />
            <div style={{ height: 10 }} />
            {style.highlightMode !== 'none' && (
              <Field label={style.highlightMode === 'karaoke' ? 'Já dita' : style.highlightMode === 'box' ? 'Cor caixa' : 'Cor'}>
                <ColorField label="Cor do destaque" value={style.highlightColor} onChange={(v) => onChange({ highlightColor: v })} />
              </Field>
            )}
            {style.highlightMode === 'box' && (
              <Field label="Texto caixa">
                <ColorField label="Cor do texto na caixa" value={style.highlightTextColor} onChange={(v) => onChange({ highlightTextColor: v })} />
              </Field>
            )}
            {style.highlightMode === 'karaoke' && (
              <Field label="Por dizer">
                <ColorField label="Cor das palavras por dizer" value={style.upcomingColor} onChange={(v) => onChange({ upcomingColor: v })} />
              </Field>
            )}
            <Field label="Aumentar">
              <Slider label="Aumentar palavra ativa" value={style.activeScale} min={1} max={1.35} step={0.01} format={(v) => (v === 1 ? 'Não' : `${Math.round((v - 1) * 100)}%`)} onChange={(v) => onChange({ activeScale: v })} />
            </Field>
          </Group>
        </>
      )}

      {tab === 'emphasis' && (
        <>
          <Group title="Palavras-chave" aside={<Switch label="Usar palavras-chave" checked={style.emphasisMode !== 'none'} onChange={(v) => onChange({ emphasisMode: v ? 'auto' : 'none' })} />}>
            <p className="subtle" style={{ margin: 0, fontSize: 12.5 }}>
              As palavras mais importantes ganham uma segunda fonte, maior. Ao corrigir o texto podes marcar ou desmarcar cada palavra.
            </p>
          </Group>
          {style.emphasisMode !== 'none' && (
            <>
              <Group title="Fonte das palavras-chave">
                <FontPicker
                  label="Fonte das palavras-chave"
                  family={style.emphasisFontFamily}
                  weight={style.emphasisFontWeight}
                  italic={style.emphasisItalic}
                  onChange={(f) => onChange({ emphasisFontFamily: f.family, emphasisFontWeight: f.weight, emphasisItalic: f.italic })}
                />
                <Field label="Tamanho">
                  <Slider label="Tamanho das palavras-chave" value={style.emphasisScale} min={0.8} max={2.8} step={0.01} format={(v) => `${v.toFixed(2)}×`} onChange={(v) => onChange({ emphasisScale: v })} />
                </Field>
                <Field label="Espaçamento">
                  <Slider label="Espaçamento das palavras-chave" value={style.emphasisLetterSpacing} min={-0.08} max={0.1} step={0.005} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ emphasisLetterSpacing: v })} />
                </Field>
                <Field label="Cor">
                  <ColorField label="Cor das palavras-chave" value={style.emphasisColor} onChange={(v) => onChange({ emphasisColor: v })} />
                </Field>
              </Group>
              <Group title="Quantas palavras destacar">
                <Field label="Frequência">
                  <Slider label="Uma palavra-chave a cada N palavras" value={style.emphasisEvery} min={2} max={8} step={1} format={(v) => `1 em ${v}`} onChange={(v) => onChange({ emphasisEvery: v })} />
                </Field>
                {onAiEmphasis && (
                  <button className="btn btn-block" onClick={onAiEmphasis} disabled={aiBusy}>
                    {aiBusy ? <span className="spinner" /> : <IconSparkle size={15} />} Escolher de novo as palavras-chave
                  </button>
                )}
              </Group>
            </>
          )}
        </>
      )}

      {tab === 'animation' && (
        <>
          <Group title="Entrada de cada bloco">
            <Segmented
              label="Entrada do bloco"
              value={style.pageAnimation}
              options={[
                { value: 'none', label: 'Corte' },
                { value: 'pop', label: 'Pop' },
                { value: 'bounce', label: 'Salto' },
                { value: 'slide', label: 'Subir' },
                { value: 'fade', label: 'Fade' },
              ]}
              onChange={(v) => animate({ pageAnimation: v })}
            />
          </Group>
          <Group title="Palavras">
            <Segmented
              label="Como as palavras aparecem"
              value={style.wordAnimation}
              options={[
                { value: 'none', label: 'Juntas' },
                { value: 'reveal', label: 'Uma a uma' },
                { value: 'fade', label: 'Fade' },
                { value: 'rise', label: 'Subir' },
                { value: 'pop', label: 'Pop' },
              ]}
              onChange={(v) => animate({ wordAnimation: v })}
            />
            {onAnimate && (
              <p className="subtle" style={{ margin: '10px 0 0', fontSize: 12.5 }}>
                Ao escolher, o bloco atual toca para veres o resultado.
              </p>
            )}
          </Group>
        </>
      )}

      {tab === 'layout' && (
        <>
          <Group title="Alinhamento">
            <Segmented
              label="Alinhamento"
              value={style.textAlign}
              options={[
                { value: 'center', label: 'Centro' },
                { value: 'left', label: 'Esquerda' },
              ]}
              onChange={(v) => onChange({ textAlign: v })}
            />
          </Group>
          <Group
            title="Posição"
            aside={
              <button className="btn btn-sm" onClick={() => onChange({ positionX: 0.5, positionY: 0.5 })}>
                Centrar
              </button>
            }
          >
            <p className="subtle" style={{ margin: '0 0 10px', fontSize: 12.5 }}>
              Arrasta a legenda diretamente no vídeo. As linhas azuis indicam quando está centrada.
            </p>
            <Field label="Vertical">
              <Slider label="Posição vertical" value={style.positionY} min={0.05} max={0.95} step={0.005} format={pct} onChange={(v) => onChange({ positionY: v })} />
            </Field>
            <Field label="Horizontal">
              <Slider label="Posição horizontal" value={style.positionX} min={0.1} max={0.9} step={0.005} format={pct} onChange={(v) => onChange({ positionX: v })} />
            </Field>
          </Group>
          <Group title="Blocos">
            <Field label="Palavras">
              <Slider label="Máximo de palavras por bloco" value={style.maxWords} min={1} max={12} step={1} onChange={(v) => onChange({ maxWords: v })} />
            </Field>
            <Field label="Linhas">
              <Segmented label="Linhas" value={style.maxLines} options={[1, 2, 3].map((n) => ({ value: n, label: String(n) }))} onChange={(v) => onChange({ maxLines: v })} />
            </Field>
            <Field label="Linhas longas">
              <Segmented
                label="Linhas longas"
                value={style.lineFit}
                options={[
                  { value: 'shrink', label: 'Encolher' },
                  { value: 'wrap', label: 'Quebrar' },
                ]}
                onChange={(v) => onChange({ lineFit: v })}
              />
            </Field>
            {style.lineFit === 'shrink' && (
              <Field label="Por linha">
                <Slider label="Palavras por linha" value={style.wordsPerLine} min={1} max={8} step={1} onChange={(v) => onChange({ wordsPerLine: v })} />
              </Field>
            )}
            <Field label="Largura">
              <Slider label="Largura máxima" value={style.maxWidth} min={0.35} max={0.95} step={0.01} format={pct} onChange={(v) => onChange({ maxWidth: v })} />
            </Field>
          </Group>
        </>
      )}
    </div>
  );
}
