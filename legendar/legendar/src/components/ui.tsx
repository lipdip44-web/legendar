import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useBack, useDragToClose } from '../lib/device';
import { IconCheck } from './icons';

export function Modal({
  title,
  description,
  children,
  onClose,
  actions,
  width,
}: {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  onClose?: () => void;
  actions?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useBack(() => onClose?.());
  const drag = useDragToClose(ref, onClose);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} style={width ? { width: `min(100%, ${width}px)` } : undefined}>
        <div className={`grab${onClose ? '' : ' fixed'}`} {...drag} aria-hidden="true" />
        <h3>{title}</h3>
        {description && <div className="desc">{description}</div>}
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label?: string;
}) {
  return (
    <div className="seg-ctl" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.value)} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  format,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  label?: string;
}) {
  const p = ((value - min) / (max - min)) * 100;
  return (
    <div className="slider">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        style={{ ['--p' as string]: `${Math.max(0, Math.min(100, p))}%` }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output>{format ? format(value) : value}</output>
    </div>
  );
}

export function ColorField({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div className="color">
      <span className="swatch" style={{ background: value }}>
        <input type="color" value={value.length === 7 ? value : '#ffffff'} aria-label={label} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      </span>
      <input
        className="input"
        value={text}
        maxLength={7}
        aria-label={label ? `${label} (hex)` : undefined}
        onChange={(e) => {
          const v = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
          setText(v);
          if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toUpperCase());
        }}
        onBlur={() => setText(value)}
      />
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className="switch" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

export function Field({ label, children, stack }: { label: string; children: ReactNode; stack?: boolean }) {
  const id = useId();
  return (
    <div className={`field${stack ? ' stack' : ''}`}>
      <span className="label" id={id}>
        {label}
      </span>
      <div aria-labelledby={id}>{children}</div>
    </div>
  );
}

export function Group({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="group">
      <div className="group-title">
        <span>{title}</span>
        {aside}
      </div>
      {children}
    </section>
  );
}

export interface StepDef {
  key: string;
  label: string;
}

export function Steps({ steps, current, detail }: { steps: StepDef[]; current: string; detail?: string }) {
  const ci = steps.findIndex((s) => s.key === current);
  return (
    <div className="steps">
      {steps.map((s, i) => {
        const state = i < ci ? 'done' : i === ci ? 'on' : '';
        return (
          <div key={s.key} className={`step ${state}`}>
            <span className="dot">{state === 'done' ? <IconCheck size={13} strokeWidth={3} /> : state === 'on' ? <span className="spinner" /> : null}</span>
            <span>{s.label}</span>
            {state === 'on' && detail && <span className="detail">{detail}</span>}
          </div>
        );
      })}
    </div>
  );
}

export function Option({
  checked,
  onClick,
  title,
  children,
  aside,
}: {
  checked: boolean;
  onClick: () => void;
  title: string;
  children?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <button type="button" className="option" role="radio" aria-checked={checked} onClick={onClick}>
      <span className="radio" />
      <span style={{ flex: 1 }}>
        <strong>{title}</strong>
        <span>{children}</span>
      </span>
      {aside}
    </button>
  );
}

export function formatTime(s: number, withMs = false): string {
  if (!Number.isFinite(s)) s = 0;
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return withMs ? `${m}:${sec.toFixed(2).padStart(5, '0')}` : `${m}:${Math.floor(sec).toString().padStart(2, '0')}`;
}
