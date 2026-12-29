// Composes one definition into what Sent sends. Sent delivers an RCS message as text plus suggestion chips: the template header is put in front of
// the text, the footer after it, and the first four buttons become chips (docs: /reference/api/template-definition#channel-support). SMS carries the
// body only, so a card or a carousel becomes a body that holds everything a person needs: the title, the description, the links, the numbers and the
// word to reply with.

import { LIMITS } from './limits.ts';
import type { Action, Card, Carousel, RichMessage } from './model.ts';
import { countryOf, normalizePhone } from './phone.ts';
import { toSentText, variablesIn } from './text.ts';

export interface ResolvedAction {
  // Position in the order the actions are shown, from 0.
  index: number;
  // The card of a carousel the action belongs to, or null for the action of a card.
  cardIndex: number | null;
  action: Action;
  label: string;
  // The word to type on SMS. Only a reply action has one.
  keyword: string | null;
  // True for the first four, which Sent shows as chips on RCS.
  chip: boolean;
}

export interface ComposeOptions {
  // The last line of the SMS text. Sent adds the STOP chip on RCS itself, so this line is for SMS only. False leaves it out.
  optOutLine?: string | false;
}

export interface Composition {
  // Texts with `{{name}}` placeholders.
  header: string;
  footer: string;
  rcsBody: string;
  smsBody: string;
  actions: ResolvedAction[];
  // The actions Sent shows as chips, in order.
  chips: ResolvedAction[];
  // Every variable the three texts use, in order of first use.
  variables: string[];
}

export const DEFAULT_OPT_OUT_LINE = 'Reply STOP to opt out.';

const clean = (text: string | undefined): string => (text ?? '').replace(/\r\n?/g, '\n').trim();

// The word a person types: the first word of the label, upper case, letters and digits only, at most 20 characters.
export function deriveKeyword(label: string): string {
  const first = clean(label).split(/\s+/)[0] ?? '';
  return first.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
}

export function actionsOf(message: RichMessage): { action: Action; cardIndex: number | null }[] {
  if (message.kind === 'card') return message.actions.map((action) => ({ action, cardIndex: null }));
  const found: { action: Action; cardIndex: number | null }[] = [];
  message.cards.forEach((card, cardIndex) => {
    if (card.action) found.push({ action: card.action, cardIndex });
  });
  return found;
}

export function resolveActions(message: RichMessage): ResolvedAction[] {
  const taken = new Set<string>();
  return actionsOf(message).map(({ action, cardIndex }, index) => {
    let keyword: string | null = null;
    if (action.type === 'reply') {
      const base = clean(action.keyword).toUpperCase() || deriveKeyword(action.label) || `REPLY${index + 1}`;
      keyword = base;
      // Two derived keywords that collide get a number, so each word means one action. An explicit keyword is left alone and the validator reports a clash.
      if (!action.keyword) for (let n = 2; taken.has(keyword); n += 1) keyword = `${base}${n}`;
      taken.add(keyword);
    }
    return { index, cardIndex, action, label: clean(action.label), keyword, chip: index < LIMITS.rcsChips };
  });
}

// The number as E.164, which is what the button carries and the SMS text shows. A number that cannot be read stays as written, and the validator refuses it.
const callNumber = (phone: string): string => normalizePhone(clean(phone)) ?? clean(phone);

function actionLine(resolved: ResolvedAction): string {
  const { action, label } = resolved;
  if (action.type === 'url') return `${label}: ${clean(action.url)}`;
  if (action.type === 'call') return `${label}: ${callNumber(action.phone)}`;
  return `${label}: reply ${resolved.keyword}`;
}

const pictureLine = (picture: { url: string; alt: string } | undefined): string => (picture ? `Photo (${clean(picture.alt)}): ${clean(picture.url)}` : '');
const join = (parts: (string | undefined)[], separator: string): string => parts.filter((part): part is string => part !== undefined && part !== '').join(separator);

function composeCard(card: Card, actions: ResolvedAction[], opt: Required<ComposeOptions>) {
  const body = join([clean(card.description), pictureLine(card.picture)], '\n');
  const beyond = actions.filter((entry) => !entry.chip).map(actionLine);
  const tail = join([clean(card.footer), opt.optOutLine || undefined], '\n');
  return {
    header: clean(card.title),
    footer: clean(card.footer),
    rcsBody: join([body, join(beyond, '\n')], '\n\n'),
    smsBody: join([join([clean(card.title), body], '\n'), join(actions.map(actionLine), '\n'), tail], '\n\n'),
  };
}

function composeCarousel(carousel: Carousel, actions: ResolvedAction[], opt: Required<ComposeOptions>) {
  const entry = (index: number) => actions.find((resolved) => resolved.cardIndex === index);
  const blocks = (forSms: boolean) =>
    carousel.cards.map((card, index) => {
      const resolved = entry(index);
      const line = resolved && (forSms || !resolved.chip) ? actionLine(resolved) : '';
      return join([`${index + 1}. ${clean(card.title)}`, clean(card.description), pictureLine(card.picture), line], '\n');
    });
  const intro = clean(carousel.intro);
  const tail = join([clean(carousel.footer), opt.optOutLine || undefined], '\n');
  return {
    header: clean(carousel.title),
    footer: clean(carousel.footer),
    rcsBody: join([intro, ...blocks(false)], '\n\n'),
    smsBody: join([clean(carousel.title), intro, ...blocks(true), tail], '\n\n'),
  };
}

export function compose(message: RichMessage, options: ComposeOptions = {}): Composition {
  const opt: Required<ComposeOptions> = { optOutLine: options.optOutLine ?? DEFAULT_OPT_OUT_LINE };
  const actions = resolveActions(message);
  const texts = message.kind === 'card' ? composeCard(message, actions, opt) : composeCarousel(message, actions, opt);
  const variables = [...new Set([...variablesIn(texts.header), ...variablesIn(texts.rcsBody), ...variablesIn(texts.smsBody), ...variablesIn(texts.footer)])];
  return { ...texts, actions, chips: actions.filter((entry) => entry.chip), variables };
}

// What a send fills in: the sample of each variable, replaced by the value the caller gives.
export function valuesFor(message: RichMessage, given: Readonly<Record<string, string>> = {}): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [name, sample] of Object.entries(message.variables ?? {})) values[name] = Object.hasOwn(given, name) ? (given[name] as string) : sample;
  return values;
}

// ---- The POST /v3/templates request. Field names are the ones of https://docs.sent.dm/reference/api/template-definition.

interface VariableJson {
  id: number;
  name: string;
  type: 'variable';
  props: { variableType: 'text'; sample: string };
}
interface TextJson {
  type: 'text';
  template: string;
  variables?: VariableJson[];
}
export interface ButtonJson {
  id: number;
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
  props: { text: string; quickReplyType?: 'custom'; urlType?: 'static'; url?: string; countryCode?: string; phoneNumber?: string };
}
export interface TemplateDefinitionJson {
  header?: TextJson;
  body: { multiChannel: TextJson; rcs: TextJson };
  footer?: { type: 'text'; template: string };
  buttons?: ButtonJson[];
  definitionVersion: '1.0';
}
export interface TemplatePayload {
  name: string;
  category: 'UTILITY' | 'MARKETING';
  language: string;
  definition: TemplateDefinitionJson;
  submit_for_review: boolean;
}

function textJson(text: string, samples: Readonly<Record<string, string>>): TextJson {
  const names = variablesIn(text);
  const json: TextJson = { type: 'text', template: toSentText(text, names) };
  if (names.length > 0) json.variables = names.map((name, id) => ({ id, name, type: 'variable', props: { variableType: 'text', sample: Object.hasOwn(samples, name) ? (samples[name] as string) : '' } }));
  return json;
}

// A phone button names the country of its number, which is read from the number.
export function buttonOf(resolved: ResolvedAction, id: number): ButtonJson {
  const { action } = resolved;
  if (action.type === 'url') return { id, type: 'URL', props: { text: resolved.label, urlType: 'static', url: clean(action.url) } };
  if (action.type === 'call') return { id, type: 'PHONE_NUMBER', props: { text: resolved.label, countryCode: countryOf(callNumber(action.phone)) ?? 'US', phoneNumber: callNumber(action.phone) } };
  return { id, type: 'QUICK_REPLY', props: { text: resolved.label, quickReplyType: 'custom' } };
}

// The body of POST /v3/templates for a definition. The shared body is the SMS text and the `rcs` body is the RCS text: Sent uses the shared body for
// every channel that has no body of its own, and a template may not carry an `rcs` body alone. Only the four actions Sent shows as chips become buttons.
export function toTemplatePayload(message: RichMessage, options: ComposeOptions & { submitForReview?: boolean } = {}): TemplatePayload {
  const composed = compose(message, options);
  const samples = message.variables ?? {};
  const definition: TemplateDefinitionJson = {
    body: { multiChannel: textJson(composed.smsBody, samples), rcs: textJson(composed.rcsBody, samples) },
    definitionVersion: '1.0',
  };
  if (composed.header) definition.header = textJson(composed.header, samples);
  if (composed.footer) definition.footer = { type: 'text', template: composed.footer };
  if (composed.chips.length > 0) definition.buttons = composed.chips.map((chip, index) => buttonOf(chip, index + 1));
  return {
    name: clean(message.name).slice(0, LIMITS.templateNameChars),
    category: message.category ?? 'UTILITY',
    language: message.language ?? 'en_US',
    definition,
    submit_for_review: options.submitForReview ?? true,
  };
}

// ---- The POST /v3/messages request.

export type ChannelMode = 'auto' | 'rcs' | 'sms';

export interface SendRequest {
  to: string[];
  template: { id: string; parameters: Record<string, string> };
  // Left out for `auto`: Sent chooses the channel per recipient and falls back to SMS when RCS cannot deliver.
  channel?: ['rcs'] | ['sms'];
  sandbox?: boolean;
}

// `auto` leaves `channel` out. `["rcs", "sms"]` is never built: the channel list is a broadcast, one message per channel, and not a fallback order
// (https://docs.sent.dm/reference/channel-routing#channel-values).
export function buildSendRequest(input: { to: string; templateId: string; parameters: Record<string, string>; mode: ChannelMode; sandbox?: boolean }): SendRequest {
  const request: SendRequest = { to: [input.to], template: { id: input.templateId, parameters: input.parameters } };
  if (input.mode === 'rcs') request.channel = ['rcs'];
  if (input.mode === 'sms') request.channel = ['sms'];
  if (input.sandbox) request.sandbox = true;
  return request;
}
