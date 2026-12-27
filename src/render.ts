// What the recipient sees, for the preview and for tests. RCS is the header, the text, the footer and the chips as Sent delivers them. SMS is the
// shared body alone. Both fill the variables with a value, or with the sample of the definition.

import { compose, type ComposeOptions, valuesFor } from './compose.ts';
import { LIMITS } from './limits.ts';
import type { RichMessage } from './model.ts';
import { type SmsLength, smsLength, substitute } from './text.ts';

export interface Chip {
  label: string;
  kind: 'reply' | 'url' | 'call';
  // The address or the number, for a chip that opens or dials something.
  target: string | null;
}

export interface RcsRendering {
  header: string | null;
  text: string;
  footer: string | null;
  // The first four actions, labels cut to 25 characters as Sent cuts them.
  chips: Chip[];
  // Sent adds a STOP chip to every RCS message.
  stopChip: true;
  // Plain sentences about how this message reaches RCS.
  notes: string[];
}

export interface SmsRendering extends SmsLength {
  text: string;
}

export function renderRcs(message: RichMessage, given: Readonly<Record<string, string>> = {}, options: ComposeOptions = {}): RcsRendering {
  const composed = compose(message, options);
  const values = valuesFor(message, given);
  const chips = composed.chips.map<Chip>(({ action, label }) => ({
    label: label.slice(0, LIMITS.buttonLabelChars),
    kind: action.type,
    target: action.type === 'url' ? action.url.trim() : action.type === 'call' ? action.phone.trim() : null,
  }));
  const notes = [
    message.kind === 'carousel'
      ? `Sent does not send rich cards or carousels yet. This carousel goes out as one text with the title in front and up to ${LIMITS.rcsChips} chips, one for the action of each of the first ${LIMITS.rcsChips} cards.`
      : `Sent sends RCS as text with up to ${LIMITS.rcsChips} suggestion chips, so this card goes out as its text with the title in front and the footer after it.`,
  ];
  if (composed.actions.length > LIMITS.rcsChips) notes.push(`Action ${LIMITS.rcsChips + 1} onward is written into the text, because only ${LIMITS.rcsChips} chips are shown.`);
  const withPicture = message.kind === 'card' ? message.picture !== undefined : message.cards.some((card) => card.picture !== undefined);
  if (withPicture) notes.push('A picture is carried as a link in the text.');
  notes.push('Sent adds the STOP chip itself, so the text carries no opt out line.');
  return {
    header: composed.header === '' ? null : substitute(composed.header, values),
    text: substitute(composed.rcsBody, values),
    footer: composed.footer === '' ? null : substitute(composed.footer, values),
    chips,
    stopChip: true,
    notes,
  };
}

export function renderSms(message: RichMessage, given: Readonly<Record<string, string>> = {}, options: ComposeOptions = {}): SmsRendering {
  const text = substitute(compose(message, options).smsBody, valuesFor(message, given));
  return { text, ...smsLength(text) };
}
