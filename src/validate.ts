// The validator. Every rule comes from the Sent docs and is named by a stable `rule` code. An error is something Sent refuses when the template is
// saved, or something that would make a send go wrong. A warning is something that works and costs or reads worse than the person probably wants.
// https://docs.sent.dm/reference/api/template-definition#content-rules-and-limits

import { compose, type ComposeOptions, type ResolvedAction } from './compose.ts';
import { LIMITS, RESERVED_KEYWORDS } from './limits.ts';
import type { Action, Issue, RichMessage } from './model.ts';
import { normalizePhone } from './phone.ts';
import { hasEmoji, hasHidden, hasMarkup, hasNewline, hasPlaceholder, smsLength, substitute, toSentText, VARIABLE_NAME, variablesIn, wordCount } from './text.ts';

export const hasErrors = (issues: readonly Issue[]): boolean => issues.some((issue) => issue.severity === 'error');

const KEYWORD = /^[A-Z0-9]{1,20}$/;
// A call button number: a plus, then ASCII digits that may be grouped with spaces, dots, dashes and brackets.
const CALL_NUMBER = /^\+[0-9][0-9 ().-]*$/;

export function validate(message: RichMessage, options: ComposeOptions = {}): Issue[] {
  const issues: Issue[] = [];
  const add = (severity: Issue['severity'], path: string, rule: string, text: string) => void issues.push({ severity, path, rule, message: text });
  const error = (path: string, rule: string, text: string) => add('error', path, rule, text);
  const warn = (path: string, rule: string, text: string) => add('warning', path, rule, text);

  // The length and the formatting characters are those of the text Sent stores, where `{{name}}` is `{{0:variable}}`: a variable named order_id is not
  // markup, and a variable takes 14 characters of a header and not the 5 it takes here.
  const staticText = (path: string, value: string, what: string, max: number) => {
    const stored = toSentText(value, variablesIn(value));
    if (stored.length > max) error(path, `${what}-too-long`, `The ${what} is ${stored.length} characters. Sent allows ${max}.`);
    if (hasNewline(value)) error(path, `${what}-newline`, `The ${what} cannot contain a line break.`);
    if (hasEmoji(value)) error(path, `${what}-emoji`, `The ${what} cannot contain an emoji.`);
    if (hasMarkup(stored)) error(path, `${what}-markup`, `The ${what} cannot contain the formatting characters * _ or ~.`);
    if (hasHidden(value)) error(path, `${what}-hidden`, `The ${what} cannot contain a control, zero width or text direction character.`);
  };

  // ---- Name, title, footer
  const name = message.name.trim();
  if (name === '') error('name', 'name-required', 'Give the template a name.');
  else if (name.length > LIMITS.templateNameChars) error('name', 'name-too-long', `The name is ${name.length} characters. Sent allows ${LIMITS.templateNameChars}.`);
  else if (/^sent_/i.test(name)) error('name', 'name-reserved', 'Sent reserves names that start with sent_.');

  const title = message.title.trim();
  if (title === '') error('title', 'title-required', 'Give the message a title. RCS shows it above the text and SMS uses it as the first line.');
  else {
    staticText('title', title, 'header', LIMITS.headerChars);
    if (variablesIn(title).length > LIMITS.headerVariables) error('title', 'header-variables', `The title can hold ${LIMITS.headerVariables} variable.`);
  }

  const footer = (message.footer ?? '').trim();
  if (footer !== '') {
    staticText('footer', footer, 'footer', LIMITS.footerChars);
    if (hasPlaceholder(footer)) error('footer', 'footer-variables', 'The footer cannot contain variables.');
  }

  // ---- Content
  if (message.kind === 'card') {
    if (message.description.trim() === '') error('description', 'description-required', 'Write the description.');
    pictureIssues('picture', message.picture);
  } else {
    if (message.cards.length < LIMITS.carouselMinCards || message.cards.length > LIMITS.carouselMaxCards) {
      error('cards', 'cards-count', `A carousel holds ${LIMITS.carouselMinCards} to ${LIMITS.carouselMaxCards} cards, and this one has ${message.cards.length}.`);
    }
    message.cards.forEach((card, index) => {
      if (card.title.trim() === '') error(`cards[${index}].title`, 'card-title-required', `Give card ${index + 1} a title.`);
      if (card.description.trim() === '') error(`cards[${index}].description`, 'card-description-required', `Write the description of card ${index + 1}.`);
      pictureIssues(`cards[${index}].picture`, card.picture);
    });
  }

  function pictureIssues(path: string, picture: { url: string; alt: string } | undefined) {
    if (!picture) return;
    if (!isHttpUrl(picture.url)) error(`${path}.url`, 'picture-url', 'The picture address must start with https:// or http://.');
    else if (picture.url.length > LIMITS.buttonUrlChars) error(`${path}.url`, 'url-too-long', `The address is ${picture.url.length} characters. Sent allows ${LIMITS.buttonUrlChars} in a button.`);
    if (picture.alt.trim() === '') error(`${path}.alt`, 'picture-alt', 'Describe the picture. The description is what SMS and RCS carry.');
    if (hasPlaceholder(picture.url) || hasPlaceholder(picture.alt)) error(path, 'placeholder-not-allowed', 'A picture cannot contain variables.');
  }

  // ---- Actions
  const composed = compose(message, options);
  const actionPath = (entry: ResolvedAction, field: string) => (entry.cardIndex === null ? `actions[${entry.index}].${field}` : `cards[${entry.cardIndex}].action.${field}`);
  if (composed.actions.length > LIMITS.templateButtons) error('actions', 'too-many-actions', `A message holds ${LIMITS.templateButtons} actions at most, and this one has ${composed.actions.length}.`);
  else if (composed.actions.length > LIMITS.rcsChips) {
    warn('actions', 'actions-beyond-chips', `Sent shows ${LIMITS.rcsChips} chips on RCS, so action ${LIMITS.rcsChips + 1}${composed.actions.length > LIMITS.rcsChips + 1 ? ` to ${composed.actions.length}` : ''} appear only as text.`);
  }

  const labels = new Map<string, number>();
  const keywords = new Map<string, number>();
  for (const entry of composed.actions) {
    const { action } = entry;
    const label = entry.label;
    if (label === '') error(actionPath(entry, 'label'), 'label-required', 'Give the action a label.');
    else {
      staticText(actionPath(entry, 'label'), label, 'label', LIMITS.buttonLabelChars);
      if (hasPlaceholder(label)) error(actionPath(entry, 'label'), 'label-variables', 'A label is static text: Sent refuses a variable in it.');
      if (RESERVED_KEYWORDS.includes(label.toUpperCase())) {
        error(actionPath(entry, 'label'), 'label-reserved', `A tap on ${label} arrives as the word ${label.toUpperCase()}, which Sent answers itself, so the tap would not reach your app. Pick another label.`);
      }
      const key = label.normalize('NFC').toLowerCase();
      if (labels.has(key)) error(actionPath(entry, 'label'), 'label-duplicate', `Actions ${(labels.get(key) as number) + 1} and ${entry.index + 1} have the same label, so a tap cannot be told apart.`);
      else labels.set(key, entry.index);
    }
    actionFieldIssues(entry, action);
    if (entry.keyword !== null) {
      if (!KEYWORD.test(entry.keyword)) error(actionPath(entry, 'keyword'), 'keyword-invalid', 'A reply word is 1 to 20 letters or digits.');
      else if (RESERVED_KEYWORDS.includes(entry.keyword)) error(actionPath(entry, 'keyword'), 'keyword-reserved', `${entry.keyword} is a keyword that Sent answers itself. Pick another word.`);
      if (keywords.has(entry.keyword)) error(actionPath(entry, 'keyword'), 'keyword-duplicate', `Two replies use the word ${entry.keyword}.`);
      keywords.set(entry.keyword, entry.index);
    }
  }

  function actionFieldIssues(entry: ResolvedAction, action: Action) {
    if (action.type === 'url') {
      if (!isHttpUrl(action.url)) error(actionPath(entry, 'url'), 'url-invalid', 'The address must start with https:// or http://.');
      else if (action.url.trim().length > LIMITS.buttonUrlChars) error(actionPath(entry, 'url'), 'url-too-long', `The address is ${action.url.trim().length} characters. Sent allows ${LIMITS.buttonUrlChars}.`);
      if (hasPlaceholder(action.url)) error(actionPath(entry, 'url'), 'placeholder-not-allowed', 'Put the variable in the text. A button address here is static.');
    } else if (action.type === 'call') {
      if (!CALL_NUMBER.test(action.phone.trim()) || normalizePhone(action.phone) === null) error(actionPath(entry, 'phone'), 'phone-invalid', 'Write the number in international format, such as +12125550142.');
    }
  }

  const buttons = composed.chips.map((chip) => chip.action.type);
  if (buttons.filter((type) => type === 'url').length > LIMITS.urlButtons) error('actions', 'too-many-url-buttons', `Sent allows ${LIMITS.urlButtons} link buttons, and they are among the first ${LIMITS.rcsChips} actions.`);
  if (buttons.filter((type) => type === 'call').length > LIMITS.phoneButtons) error('actions', 'too-many-phone-buttons', `Sent allows ${LIMITS.phoneButtons} call button, and it is among the first ${LIMITS.rcsChips} actions.`);

  // ---- Variables
  const declared = message.variables ?? {};
  const used = new Set(composed.variables);
  for (const variable of composed.variables) {
    if (!VARIABLE_NAME.test(variable)) error('variables', 'variable-name', `{{${variable}}} is not a variable name. Use letters, digits and underscores, starting with a letter, such as {{firstName}}.`);
    else if (!Object.hasOwn(declared, variable)) error('variables', 'variable-undeclared', `{{${variable}}} is used and not declared. Add it with a sample value.`);
  }
  for (const [declaredName, sample] of Object.entries(declared)) {
    if (!VARIABLE_NAME.test(declaredName)) error('variables', 'variable-name', `${declaredName} is not a variable name. Use letters, digits and underscores, starting with a letter.`);
    else if (!used.has(declaredName)) warn('variables', 'variable-unused', `The variable ${declaredName} is declared and not used.`);
    if (sample.trim() === '') error('variables', 'variable-sample', `Give ${declaredName} a sample value. Sent shows it in review.`);
  }

  // ---- The two bodies Sent stores
  bodyRules('rcsBody', composed.rcsBody, 'RCS text', LIMITS.rcsBodyChars, 'rcs');
  bodyRules('smsBody', composed.smsBody, 'SMS text', LIMITS.bodyChars, 'sms');

  function bodyRules(path: string, text: string, what: string, max: number, code: string) {
    if (text.trim() === '') return;
    // Counted with the placeholders as Sent stores them, not substituted, so `{{0:variable}}` (14 characters) stands for each variable.
    const names = variablesIn(text);
    const stored = toSentText(text, names);
    if (stored.length > max) error(path, `${code}-body-too-long`, `The ${what} is ${stored.length} characters. Sent allows ${max}.`);
    if (hasHidden(text)) error(path, `${code}-hidden`, `The ${what} cannot contain a control, zero width or text direction character.`);
    if (names.length > 0) {
      const before = text.slice(0, text.search(/\{\{/));
      const after = text.slice(text.lastIndexOf('}}') + 2);
      if (!/\p{L}/u.test(before)) error(path, `${code}-letter-before`, `The ${what} needs a letter before its first variable.`);
      if (!/\p{L}/u.test(after)) error(path, `${code}-letter-after`, `The ${what} needs a letter after its last variable. Trailing punctuation does not count.`);
      if (wordCount(text) < names.length * 2 + 1) error(path, `${code}-words`, `The ${what} needs at least ${names.length * 2 + 1} words around ${names.length} variable${names.length === 1 ? '' : 's'}.`);
      if (/\{\{[^{}]*\}\}\s*\{\{/.test(text)) error(path, `${code}-adjacent`, `Two variables of the ${what} are next to each other. Put a word between them.`);
    }
    if (/^\n|\n$/.test(text)) error(path, `${code}-edge-newline`, `The ${what} cannot start or end with a line break.`);
    if (/\n{3,}/.test(text)) error(path, `${code}-blank-lines`, `The ${what} cannot have more than two line breaks together.`);
    if (/ {5,}/.test(text)) error(path, `${code}-spaces`, `The ${what} cannot have more than four spaces together.`);
  }

  // ---- What the SMS fallback costs
  const samples = declared;
  const sms = smsLength(substitute(composed.smsBody, samples));
  if (sms.encoding === 'UCS-2' && sms.units > 0) warn('smsBody', 'sms-unicode', 'The SMS text has a character outside GSM-7, so the whole message is sent as Unicode and fits 70 characters in a segment.');
  if (sms.segments > 1) warn('smsBody', 'sms-segments', `The SMS text is ${sms.segments} segments. Each segment of a long SMS is billed as a message.`);

  return issues;
}

// An address Sent can open: a scheme, two slashes, a host with a dot and no empty part, and no space, control or invisible character anywhere.
// `new URL` alone also accepts `https:a.co`, `https:///a.co` and an address with a line break in it, which it quietly removes.
const ADDRESS = /^https?:\/\/(?!\/)\S+$/i;
function isHttpUrl(value: string): boolean {
  const text = value.trim();
  if (!ADDRESS.test(text) || hasHidden(text)) return false;
  try {
    return /^(?:[^.]+\.)+[^.]+$/.test(new URL(text).hostname);
  } catch {
    return false;
  }
}
