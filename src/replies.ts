// Turns an inbound text into the action of the card it answers. On RCS a tap on a suggested reply arrives as a `message.received` event whose
// `payload.text` is the chip's reply text (https://docs.sent.dm/start/guides/two-way-conversations#rcs-suggestion-chips), and the docs' RCS example
// shows it as `Tapped: View order`. On SMS the person types the reply word. Both are matched here, so one inbox serves both channels.

import type { ResolvedAction } from './compose.ts';
import { OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS } from './limits.ts';

export interface ReplyMatch {
  actionIndex: number;
  label: string;
  via: 'label' | 'keyword';
}

const normalize = (value: string): string => value.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase();

// A tap can arrive with the prefix the docs show, and a typed answer can carry the reply word with a full stop or in other case.
function candidates(text: string): string[] {
  const plain = normalize(text);
  const withoutPrefix = plain.replace(/^tapped:\s*/, '');
  let end = withoutPrefix.length;
  while (end > 0 && (withoutPrefix[end - 1] === '.' || withoutPrefix[end - 1] === '!')) end -= 1;
  return [...new Set([plain, withoutPrefix, withoutPrefix.slice(0, end)])];
}

export function matchReply(text: string, actions: readonly ResolvedAction[]): ReplyMatch | null {
  const options = candidates(text);
  for (const entry of actions) {
    if (entry.action.type !== 'reply') continue;
    if (options.includes(normalize(entry.label))) return { actionIndex: entry.index, label: entry.label, via: 'label' };
  }
  for (const entry of actions) {
    if (entry.action.type !== 'reply' || entry.keyword === null) continue;
    if (options.includes(normalize(entry.keyword))) return { actionIndex: entry.index, label: entry.label, via: 'keyword' };
  }
  return null;
}

// Sent matches a keyword only when the whole trimmed text equals it, ignoring case (https://docs.sent.dm/reference/two-way-messaging#matching-rules).
export const isOptOutText = (text: string): boolean => OPT_OUT_KEYWORDS.includes(text.trim().toUpperCase());
export const isOptInText = (text: string): boolean => OPT_IN_KEYWORDS.includes(text.trim().toUpperCase());
