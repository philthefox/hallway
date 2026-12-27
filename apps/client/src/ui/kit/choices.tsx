import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface Option<T extends string> { value: T; label: string; hint?: string; disabled?: boolean; testid?: string }

/** A group of radios as one stop for the Tab key: the arrow keys move and choose, as in every radio group. */
function useRadioKeys<T extends string>(options: readonly Option<T>[], value: T, onChange: (v: T) => void) {
  const ref = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = Math.max(0, options.findIndex(o => o.value === value));
    for (let i = 1; i <= options.length; i++) {
      const j = (((at + step * i) % options.length) + options.length) % options.length;
      if (options[j].disabled) continue;
      onChange(options[j].value);
      ref.current?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus();
      return;
    }
  };
  // The chosen one is the stop; when nothing is chosen, the first that can be.
  const stop = options.some(o => o.value === value) ? value : options.find(o => !o.disabled)?.value;
  return { ref, onKeyDown, stop };
}

/** A few choices side by side, one of them on: views of the same thing, a filter. */
export function SegmentedControl<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; testid?: string }[]; onChange: (v: T) => void; label: string }) {
  const keys = useRadioKeys(options, value, onChange);
  return (
    <div ref={keys.ref} className="vo-seg" role="radiogroup" aria-label={label} onKeyDown={keys.onKeyDown}>
      {options.map(o => (
        <button key={o.value} type="button" className="vo-seg-item" role="radio" aria-checked={o.value === value} tabIndex={o.value === keys.stop ? 0 : -1} data-testid={o.testid} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** Choices one under the other, each with room for a sentence: a setting with a few values. */
export function RadioRow<T extends string>({ value, options, onChange, label }: { value: T; options: Option<T>[]; onChange: (v: T) => void; label: string }) {
  const keys = useRadioKeys(options, value, onChange);
  return (
    <div ref={keys.ref} className="vo-radiogroup" role="radiogroup" aria-label={label} onKeyDown={keys.onKeyDown}>
      {options.map(o => (
        <button key={o.value} type="button" className="vo-radio" role="radio" aria-checked={o.value === value} aria-disabled={o.disabled || undefined} tabIndex={o.value === keys.stop ? 0 : -1} data-testid={o.testid}
          onClick={() => { if (!o.disabled) onChange(o.value); }}>
          <span className="vo-radio-dot" aria-hidden="true" />
          <span>{o.label}</span>
          {o.hint && <span className="vo-radio-hint">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

/** Something that is on or off, and takes effect at once. */
export function Switch({ checked, onChange, label, hint, disabled = false, testid }: { checked: boolean; onChange: (on: boolean) => void; label: string; hint?: string; disabled?: boolean; testid?: string }) {
  const id = useId();
  return (
    <label className="vo-switch">
      <span className="vo-switch-text"><span>{label}</span>{hint && <span className="vo-switch-hint" id={id}>{hint}</span>}</span>
      <input type="checkbox" role="switch" className="vo-switch-input" checked={checked} disabled={disabled} aria-describedby={hint ? id : undefined} data-testid={testid} onChange={e => onChange(e.target.checked)} />
    </label>
  );
}

/**
 * A field with its name, and under it what went wrong or what to know. The control is the child;
 * it is tied to the three with the ids handed to `children` when that is a function.
 */
export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode | ((ids: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode) }) {
  const id = useId();
  const described = error ? `${id}-e` : hint ? `${id}-h` : undefined;
  const control = typeof children === 'function' ? children({ id, ...(described ? { 'aria-describedby': described } : {}), ...(error ? { 'aria-invalid': true as const } : {}) }) : children;
  return (
    <div className={`vo-field${error ? ' is-error' : ''}`}>
      <label className="vo-field-label" htmlFor={typeof children === 'function' ? id : undefined}>{label}</label>
      {control}
      {error ? <span className="vo-field-error" id={`${id}-e`} role="alert">{error}</span> : hint && <span className="vo-field-hint" id={`${id}-h`}>{hint}</span>}
    </div>
  );
}
