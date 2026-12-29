// Text helpers shared by the composer, the validator and the previews. Nothing here touches Node, so the console can run them in the browser.

import { LIMITS } from './limits.ts';

// `{{name}}` is how a definition names a variable. Sent's own form, `{{0:variable}}`, is written by `toSentText`.
// The name is captured as written, spaces included, and trimmed by the caller: a lazy group between two optional space runs backtracks badly.
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
export const VARIABLE_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;

// The names a text uses, in order of first use.
export function variablesIn(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = (match[1] ?? '').trim();
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

export function substitute(text: string, values: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (whole, raw: string) => (Object.hasOwn(values, raw.trim()) ? (values[raw.trim()] as string) : whole));
}

// `{{name}}` becomes `{{n:variable}}`, where n is the position of the name in `names`.
export function toSentText(text: string, names: readonly string[]): string {
  return text.replace(PLACEHOLDER, (whole, raw: string) => {
    const index = names.indexOf(raw.trim());
    return index < 0 ? whole : `{{${index}:variable}}`;
  });
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u;
export const hasEmoji = (text: string): boolean => EMOJI.test(text);
export const hasMarkup = (text: string): boolean => /[*_~]/.test(text);
export const hasNewline = (text: string): boolean => /[\r\n]/.test(text);
export const hasPlaceholder = (text: string): boolean => /\{\{/.test(text);
// Characters that hide or reorder what a person reads: controls (a tab and a line break have their own rules), a lone surrogate, a zero width space, the
// text direction overrides and isolates, the line and paragraph separators, the word joiner and the byte order mark. The zero width joiner that
// builds an emoji, the zero width non joiner of Persian and the left and right marks of mixed text are not among them.
export function hasHidden(text: string): boolean {
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    if (code >= 0xd800 && code <= 0xdbff && text.charCodeAt(at + 1) >= 0xdc00 && text.charCodeAt(at + 1) <= 0xdfff) {
      at += 1;
      continue;
    }
    const control = code < 0x20 && code !== 9 && code !== 10 && code !== 13;
    const lone = code >= 0xd800 && code <= 0xdfff;
    if (control || lone || code === 0x7f || code === 0x200b || (code >= 0x2028 && code <= 0x202e) || code === 0x2060 || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff) return true;
  }
  return false;
}

// Lengths are counted the way Sent counts them: every UTF-16 code unit is one character, so `text.length`.

// Words the way Meta counts them: any run of characters between whitespace. Placeholders are removed first.
export function wordCount(text: string): number {
  return text.replace(/\{\{[^{}]*\}\}/g, ' ').split(/\s+/).filter((word) => word !== '').length;
}

// GSM 03.38 basic character set, and the extension table whose characters count as two.
const GSM_BASIC = new Set([
  ...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
]);
const GSM_EXTENSION = new Set([...'\f^{}\\[~]|€']);

export interface SmsLength {
  encoding: 'GSM-7' | 'UCS-2';
  // The characters the encoding counts: an extension character counts 2 in GSM-7, a UTF-16 code unit counts 1 in UCS-2.
  units: number;
  segments: number;
  // The limit of one segment of this message: the single message limit when it fits in one, the concatenated limit otherwise.
  perSegment: number;
}

// https://docs.sent.dm/start/concepts/sms-encoding-and-length: one character outside GSM-7 re-encodes the whole message as UCS-2.
export function smsLength(text: string): SmsLength {
  const chars = [...text];
  const gsm = chars.every((char) => GSM_BASIC.has(char) || GSM_EXTENSION.has(char));
  if (!gsm) {
    const units = text.length;
    if (units === 0) return { encoding: 'UCS-2', units, segments: 0, perSegment: LIMITS.smsUcs2Single };
    const single = units <= LIMITS.smsUcs2Single;
    return { encoding: 'UCS-2', units, segments: single ? 1 : Math.ceil(units / LIMITS.smsUcs2Segment), perSegment: single ? LIMITS.smsUcs2Single : LIMITS.smsUcs2Segment };
  }
  const cost = (char: string) => (GSM_EXTENSION.has(char) ? 2 : 1);
  const units = chars.reduce((sum, char) => sum + cost(char), 0);
  if (units === 0) return { encoding: 'GSM-7', units, segments: 0, perSegment: LIMITS.smsGsmSingle };
  if (units <= LIMITS.smsGsmSingle) return { encoding: 'GSM-7', units, segments: 1, perSegment: LIMITS.smsGsmSingle };
  // An extension character is an escape and a character, and cannot be split across a segment boundary.
  let segments = 1;
  let filled = 0;
  for (const char of chars) {
    const need = cost(char);
    if (filled + need > LIMITS.smsGsmSegment) {
      segments += 1;
      filled = 0;
    }
    filled += need;
  }
  return { encoding: 'GSM-7', units, segments, perSegment: LIMITS.smsGsmSegment };
}

// Text that came from a person or from Sent is stored and shown as text. Only characters that are never visible or that reorder what is
// shown are removed: control characters except tab and line breaks, zero width characters and the bidirectional overrides.
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  let out = '';
  for (const char of value.replace(/\r\n?/g, '\n')) {
    const code = char.codePointAt(0) ?? 0;
    const hidden = (code < 0x20 && code !== 9 && code !== 10) || code === 0x7f || (code >= 0x200b && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e) || code === 0x2060 || code === 0xfeff;
    if (!hidden) out += char;
  }
  return out;
}
