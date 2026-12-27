'use client';

import { type ReactNode, useId } from 'react';

interface Common {
  label: string;
  hint?: string | undefined;
  error?: string | undefined;
  disabled?: boolean | undefined;
}

function describedBy(id: string, hint?: string, error?: string): string | undefined {
  return [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
}

function Shell({ id, label, hint, error, children }: Common & { id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && (
        <small id={`${id}-error`} className="field-error">
          {error}
        </small>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, disabled, value, onChange, onBlur, type = 'text', inputMode, placeholder, maxLength, autoComplete, testId }: Common & { value: string; onChange: (value: string) => void; onBlur?: () => void; type?: 'text' | 'tel' | 'url' | 'password'; inputMode?: 'text' | 'tel' | 'url'; placeholder?: string; maxLength?: number; autoComplete?: string; testId?: string }) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint} error={error}>
      <input
        id={id}
        type={type}
        value={value}
        disabled={disabled}
        inputMode={inputMode}
        placeholder={placeholder}
        maxLength={maxLength}
        autoComplete={autoComplete}
        data-testid={testId}
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, hint, error)}
        onChange={(event) => onChange(event.target.value)}
        onBlur={onBlur}
      />
    </Shell>
  );
}

export function TextArea({ label, hint, error, disabled, value, onChange, rows = 3, maxLength, testId }: Common & { value: string; onChange: (value: string) => void; rows?: number; maxLength?: number; testId?: string }) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint} error={error}>
      <textarea id={id} rows={rows} value={value} disabled={disabled} maxLength={maxLength} data-testid={testId} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} onChange={(event) => onChange(event.target.value)} />
    </Shell>
  );
}

export function SelectField<T extends string>({ label, hint, disabled, value, options, onChange, testId }: Common & { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; testId?: string }) {
  const id = useId();
  return (
    <Shell id={id} label={label} hint={hint}>
      <select id={id} value={value} disabled={disabled} data-testid={testId} aria-describedby={describedBy(id, hint)} onChange={(event) => onChange(event.target.value as T)}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </Shell>
  );
}

export function Radios<T extends string>({ legend, value, options, onChange, name }: { legend: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (value: T) => void; name: string }) {
  return (
    <fieldset className="radios">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="radio">
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>
            <span className="radio-label">{option.label}</span>
            {option.hint && <small>{option.hint}</small>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
