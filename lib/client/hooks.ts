import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

export interface Loaded<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
}

// Loads a path, and again every `everyMs` while the page is visible. It keeps showing the previous data while a reload runs.
export function useLoad<T>(path: string, everyMs = 0): Loaded<T> {
  const [state, setState] = useState<{ data: T | null; error: unknown; loading: boolean }>({ data: null, error: null, loading: true });
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const id = ++latest.current;
    try {
      const data = await api<T>(path);
      if (id === latest.current) setState({ data, error: null, loading: false });
    } catch (error) {
      if (id === latest.current) setState((previous) => ({ data: previous.data, error, loading: false }));
    }
  }, [path]);

  useEffect(() => {
    void reload();
    if (everyMs <= 0) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, everyMs);
    return () => clearInterval(timer);
  }, [reload, everyMs]);

  return { ...state, reload };
}

export interface Task {
  pending: boolean;
  error: unknown;
  run: <T>(work: () => Promise<T>) => Promise<{ ok: true; value: T } | { ok: false }>;
  clear: () => void;
}

// One action at a time: a second call while one runs is ignored, so a double click cannot submit twice.
export function useTask(): Task {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);

  const run = useCallback(async <T,>(work: () => Promise<T>) => {
    if (busy.current) return { ok: false as const };
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      const value = await work();
      return { ok: true as const, value };
    } catch (caught) {
      setError(caught);
      return { ok: false as const };
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);

  return { pending, error, run, clear: useCallback(() => setError(null), []) };
}
