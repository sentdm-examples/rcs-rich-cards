import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const KEY = /^[A-Z][A-Z0-9_]*$/;

// A value that is safe on one line of .env. Quotes it when it holds a space, a hash or a dollar sign, which
// dotenv readers would otherwise treat as a comment or an expansion.
export function formatEnvValue(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('An environment value cannot contain a line break.');
  if (!/[\s#$"'`\\]/.test(value)) return value;
  if (value.includes("'")) throw new Error('A value with a single quote cannot be written safely. Edit .env by hand.');
  return `'${value}'`;
}

// Pure: sets `key` in the text of an env file, replacing its line or adding one at the end. When the key is on several lines, the first one is replaced and
// the others are removed, because a reader keeps the last (dotenv) or the first (a shell) and a stale line must not win.
export function replaceEnvValue(current: string, key: string, value: string): string {
  if (!KEY.test(key)) throw new Error(`Invalid environment variable name: ${key}`);
  if (/[\r\n]/.test(value)) throw new Error('An environment value cannot contain a line break.');
  const line = `${key}=${value}`;
  const own = new RegExp(`^${key}=`);
  if (!current.split('\n').some((entry) => own.test(entry))) {
    const separator = current.endsWith('\n') || !current ? '' : '\n';
    return `${current}${separator}${line}\n`;
  }
  let placed = false;
  return current
    .split('\n')
    .flatMap((entry) => {
      if (!own.test(entry)) return [entry];
      if (placed) return [];
      placed = true;
      return [entry.endsWith('\r') ? `${line}\r` : line];
    })
    .join('\n');
}

export function setEnvValue(file: string, key: string, value: string) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  writeFileSync(file, replaceEnvValue(current, key, value), { mode: 0o600 });
  chmodSync(file, 0o600);
}
