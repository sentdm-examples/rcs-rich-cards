import type { ReactNode } from 'react';
import { errorFix, errorMessage } from '@/lib/client/format';

export function ErrorNote({ error }: { error: unknown }) {
  if (error === null || error === undefined) return null;
  const fix = errorFix(error);
  return (
    <div className="error-note" role="alert">
      <strong>{errorMessage(error)}</strong>
      {fix && <span>{fix}</span>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <span>{children}</span>}
    </div>
  );
}

export function Loading({ label }: { label: string }) {
  return (
    <div className="loading" role="status">
      <span className="skeleton" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
