// Reads a definition from untrusted JSON, such as the body of a request from the console. It checks the shape and the size of every field and builds
// a fresh object, so nothing the caller adds rides along. It does not check the content: that is what `validate` is for, and a definition that
// breaks a rule is still a definition, which the composer shows with its errors.

import { ApiError } from './errors.ts';
import type { Action, Card, Carousel, CarouselCard, Picture, RichMessage } from './model.ts';

const MAX_TEXT = 4000;
const MAX_SHORT = 500;
const MAX_ACTIONS = 20;
const MAX_CARDS = 20;
const MAX_VARIABLES = 20;

const fail = (path: string, message: string): never => {
  throw new ApiError(400, `${path}: ${message}`, { code: 'invalid_definition' });
};

const record = (value: unknown, path: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(path, 'must be an object.');
  return value as Record<string, unknown>;
};

const str = (value: unknown, path: string, max: number): string => {
  if (typeof value !== 'string') return fail(path, 'must be text.');
  if (value.length > max) return fail(path, `must be ${max} characters or fewer.`);
  return value;
};

const optionalStr = (value: unknown, path: string, max: number): string | undefined => (value === undefined || value === null ? undefined : str(value, path, max));

function picture(value: unknown, path: string): Picture | undefined {
  if (value === undefined || value === null) return undefined;
  const found = record(value, path);
  return { url: str(found.url, `${path}.url`, MAX_SHORT), alt: str(found.alt, `${path}.alt`, MAX_SHORT) };
}

function action(value: unknown, path: string): Action {
  const found = record(value, path);
  const label = str(found.label, `${path}.label`, MAX_SHORT);
  if (found.type === 'url') return { type: 'url', label, url: str(found.url, `${path}.url`, 2100) };
  if (found.type === 'call') return { type: 'call', label, phone: str(found.phone, `${path}.phone`, 40) };
  if (found.type === 'reply') {
    const keyword = optionalStr(found.keyword, `${path}.keyword`, 40);
    return keyword === undefined ? { type: 'reply', label } : { type: 'reply', label, keyword };
  }
  return fail(`${path}.type`, 'must be reply, url or call.');
}

function variables(value: unknown): Record<string, string> | undefined {
  if (value === undefined || value === null) return undefined;
  const found = record(value, 'variables');
  const entries = Object.entries(found);
  if (entries.length > MAX_VARIABLES) fail('variables', `can hold ${MAX_VARIABLES} variables at most.`);
  const out: Record<string, string> = {};
  for (const [name, sample] of entries) {
    if (name.length > 60) fail('variables', 'a name is longer than 60 characters.');
    out[name] = str(sample, `variables.${name}`, MAX_SHORT);
  }
  return out;
}

function category(value: unknown): 'UTILITY' | 'MARKETING' | undefined {
  if (value === undefined || value === null) return undefined;
  if (value === 'UTILITY' || value === 'MARKETING') return value;
  return fail('category', 'must be UTILITY or MARKETING.');
}

function list<T>(value: unknown, path: string, max: number, read: (item: unknown, itemPath: string) => T): T[] {
  if (!Array.isArray(value)) return fail(path, 'must be a list.');
  if (value.length > max) fail(path, `can hold ${max} items at most.`);
  return value.map((item, index) => read(item, `${path}[${index}]`));
}

export function parseDefinition(input: unknown): RichMessage {
  const found = record(input, 'definition');
  const footer = optionalStr(found.footer, 'footer', MAX_SHORT);
  const declared = variables(found.variables);
  const kindOfCategory = category(found.category);
  const shared = {
    name: str(found.name, 'name', MAX_SHORT),
    title: str(found.title, 'title', MAX_SHORT),
    ...(footer !== undefined && { footer }),
    ...(declared !== undefined && { variables: declared }),
    ...(kindOfCategory !== undefined && { category: kindOfCategory }),
  };
  if (found.kind === 'card') {
    const card: Card = {
      kind: 'card',
      ...shared,
      description: str(found.description, 'description', MAX_TEXT),
      actions: list(found.actions, 'actions', MAX_ACTIONS, action),
    };
    const pic = picture(found.picture, 'picture');
    if (pic) card.picture = pic;
    return card;
  }
  if (found.kind === 'carousel') {
    const carousel: Carousel = {
      kind: 'carousel',
      ...shared,
      cards: list(found.cards, 'cards', MAX_CARDS, (item, path): CarouselCard => {
        const card = record(item, path);
        const out: CarouselCard = { title: str(card.title, `${path}.title`, MAX_SHORT), description: str(card.description, `${path}.description`, MAX_TEXT) };
        const pic = picture(card.picture, `${path}.picture`);
        if (pic) out.picture = pic;
        if (card.action !== undefined && card.action !== null) out.action = action(card.action, `${path}.action`);
        return out;
      }),
    };
    const intro = optionalStr(found.intro, 'intro', MAX_TEXT);
    if (intro !== undefined) carousel.intro = intro;
    return carousel;
  }
  return fail('kind', 'must be card or carousel.');
}
