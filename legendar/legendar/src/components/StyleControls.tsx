import type { CaptionStyle } from '../lib/types';
import { FONT_CATALOG, findFont, nearestWeight } from '../lib/captions/fontCatalog';
import { ColorField, Field, Group, Segmented, Slider, Switch } from './ui';

type Patch = (p: Partial<CaptionStyle>) => void;

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function StyleControls({ style, onChange }: { style: CaptionStyle; onChange: Patch }) {
  const def = findFont(style.fontFamily) ?? FONT_CATALOG[0];

  return (
    <div>
      <Group title="Texto">
        <Field label="Fonte">
          <select
            className="select"
            value={def.family}
            style={{ fontFamily: `"${def.family}"`, fontWeight: style.fontWeight }}
            onChange={(e) => {
              const nd = findFont(e.target.value)!;
              onChange({ fontFamily: nd.family, fontWeight: nearestWeight(nd, style.fontWeight) });
            }}
          >
            {FONT_CATALOG.map((f) => (
              <option key={f.family} value={f.family}>
                {f.family}
              </option>
            ))}
          </select>
        </Field>
        {def.weights.length > 1 && (
          <Field label="Espessura">
            <Segmented
              label="Espessura"
              value={nearestWeight(def, style.fontWeight)}
              options={def.weights.map((w) => ({ value: w, label: String(w) }))}
              onChange={(w) => onChange({ fontWeight: w })}
            />
          </Field>
        )}
        <Field label="Tamanho">
          <Slider label="Tamanho" value={style.fontSize} min={0.02} max={0.11} step={0.001} format={(v) => (v * 100).toFixed(1)} onChange={(v) => onChange({ fontSize: v })} />
        </Field>
        <Field label="Maiúsculas">
          <Switch label="Maiúsculas" checked={style.uppercase} onChange={(v) => onChange({ uppercase: v })} />
        </Field>
        <Field label="Pontuação">
          <Switch label="Mostrar pontuação" checked={!style.removePunctuation} onChange={(v) => onChange({ removePunctuation: !v })} />
        </Field>
        <Field label="Espaçamento">
          <Slider label="Espaçamento entre letras" value={style.letterSpacing} min={-0.05} max={0.15} step={0.005} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ letterSpacing: v })} />
        </Field>
      </Group>

      <Group title="Cores">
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
          <Slider label="Intensidade da sombra" value={style.shadowOpacity} min={0} max={1} step={0.05} format={(v) => (v === 0 ? 'Não' : pct(v))} onChange={(v) => onChange({ shadowOpacity: v })} />
        </Field>
        {style.shadowOpacity > 0 && (
          <>
            <Field label="Cor sombra">
              <ColorField label="Cor da sombra" value={style.shadowColor} onChange={(v) => onChange({ shadowColor: v })} />
            </Field>
            <Field label="Suavidade">
              <Slider label="Suavidade da sombra" value={style.shadowBlur} min={0} max={0.8} step={0.01} format={(v) => (v * 100).toFixed(0)} onChange={(v) => onChange({ shadowBlur: v })} />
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

      <Group title="Palavra em destaque">
        <Segmented
          label="Destaque"
          value={style.highlightMode}
          options={[
            { value: 'none', label: 'Nenhum' },
            { value: 'color', label: 'Cor' },
            { value: 'box', label: 'Caixa' },
            { value: 'karaoke', label: 'Karaoke' },
          ]}
          onChange={(v) => onChange({ highlightMode: v })}
        />
        <div style={{ height: 12 }} />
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

      <Group title="Disposição">
        <Field label="Palavras">
          <Slider label="Máximo de palavras por bloco" value={style.maxWords} min={1} max={10} step={1} onChange={(v) => onChange({ maxWords: v })} />
        </Field>
        <Field label="Linhas">
          <Segmented label="Linhas" value={style.maxLines} options={[1, 2, 3].map((n) => ({ value: n, label: String(n) }))} onChange={(v) => onChange({ maxLines: v })} />
        </Field>
        <Field label="Posição">
          <Slider label="Posição vertical" value={style.positionY} min={0.1} max={0.92} step={0.005} format={(v) => (v < 0.36 ? 'Topo' : v > 0.64 ? 'Baixo' : 'Meio')} onChange={(v) => onChange({ positionY: v })} />
        </Field>
        <Field label="Largura">
          <Slider label="Largura máxima" value={style.maxWidth} min={0.4} max={0.95} step={0.01} format={pct} onChange={(v) => onChange({ maxWidth: v })} />
        </Field>
      </Group>

      <Group title="Animação">
        <Field label="Entrada" stack>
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
            onChange={(v) => onChange({ pageAnimation: v })}
          />
        </Field>
        <Field label="Palavras" stack>
          <Segmented
            label="Palavras"
            value={style.wordAnimation}
            options={[
              { value: 'none', label: 'Todas juntas' },
              { value: 'reveal', label: 'Uma a uma' },
              { value: 'pop', label: 'Uma a uma (pop)' },
            ]}
            onChange={(v) => onChange({ wordAnimation: v })}
          />
        </Field>
      </Group>
    </div>
  );
}
