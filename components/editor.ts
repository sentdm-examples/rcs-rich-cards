import { compose } from '@/src/compose';
import { EXAMPLES } from '@/src/examples';
import type { Action, Card, Carousel, RichMessage } from '@/src/model';

// The composer edits one draft that holds the fields of a card and of a carousel, so switching the type keeps what was typed. Rows carry a `uid`
// so that React keeps the focus in a field when a row above it is removed. `toMessage` turns the draft into the definition the library takes.

export type ActionDraft = Action & { uid: string };
export interface CardDraft {
  uid: string;
  title: string;
  description: string;
  pictureUrl: string;
  pictureAlt: string;
  action: ActionDraft | null;
}
export interface Draft {
  kind: 'card' | 'carousel';
  name: string;
  title: string;
  description: string;
  intro: string;
  pictureUrl: string;
  pictureAlt: string;
  footer: string;
  category: 'UTILITY' | 'MARKETING';
  actions: ActionDraft[];
  cards: CardDraft[];
  samples: Record<string, string>;
}

let counter = 0;
export const uid = (): string => `r${++counter}`;

// A variable is named by what a person types, so `constructor` and `__proto__` are possible names: only an own entry is a value.
export const ownValue = (record: Readonly<Record<string, string>>, name: string): string | undefined => (Object.hasOwn(record, name) ? record[name] : undefined);

const stripAction = (action: ActionDraft): Action => {
  const { uid: _ignored, ...rest } = action;
  return rest.type === 'reply' && !rest.keyword ? { type: 'reply', label: rest.label } : (rest as Action);
};

const picture = (url: string, alt: string) => (url.trim() !== '' || alt.trim() !== '' ? { picture: { url, alt } } : {});

export function toMessage(draft: Draft): RichMessage {
  const shared = { name: draft.name, title: draft.title, ...(draft.footer.trim() !== '' && { footer: draft.footer }), category: draft.category };
  const bare: RichMessage =
    draft.kind === 'card'
      ? ({ kind: 'card', ...shared, description: draft.description, ...picture(draft.pictureUrl, draft.pictureAlt), actions: draft.actions.map(stripAction) } satisfies Card)
      : ({
          kind: 'carousel',
          ...shared,
          ...(draft.intro.trim() !== '' && { intro: draft.intro }),
          cards: draft.cards.map((card) => ({ title: card.title, description: card.description, ...picture(card.pictureUrl, card.pictureAlt), ...(card.action && { action: stripAction(card.action) }) })),
        } satisfies Carousel);
  // The variables are the ones the text uses, each with the sample the person typed.
  const names = compose(bare).variables;
  return { ...bare, variables: Object.fromEntries(names.map((name) => [name, ownValue(draft.samples, name) ?? ''])) };
}

const withUid = (action: Action): ActionDraft => ({ ...action, uid: uid() });

export function fromMessage(message: RichMessage): Draft {
  const base = {
    name: message.name,
    title: message.title,
    footer: message.footer ?? '',
    category: message.category ?? 'UTILITY',
    samples: { ...message.variables },
  } as const;
  if (message.kind === 'card') {
    return { kind: 'card', ...base, description: message.description, intro: '', pictureUrl: message.picture?.url ?? '', pictureAlt: message.picture?.alt ?? '', actions: message.actions.map(withUid), cards: [blankCard(), blankCard()] };
  }
  return {
    kind: 'carousel',
    ...base,
    description: '',
    intro: message.intro ?? '',
    pictureUrl: '',
    pictureAlt: '',
    actions: [],
    cards: message.cards.map((card) => ({ uid: uid(), title: card.title, description: card.description, pictureUrl: card.picture?.url ?? '', pictureAlt: card.picture?.alt ?? '', action: card.action ? withUid(card.action) : null })),
  };
}

export const blankCard = (): CardDraft => ({ uid: uid(), title: '', description: '', pictureUrl: '', pictureAlt: '', action: null });
export const blankAction = (): ActionDraft => ({ uid: uid(), type: 'reply', label: '' });

export const EXAMPLE_LIST: { key: keyof typeof EXAMPLES; label: string }[] = [
  { key: 'shipped', label: 'Order shipped card' },
  { key: 'reminder', label: 'Tasting reminder card' },
  { key: 'roasts', label: 'Weekly roasts carousel' },
];

export const exampleDraft = (key: keyof typeof EXAMPLES): Draft => fromMessage(EXAMPLES[key]);

// The same JSON whatever the order of the keys, so a definition that came back from the server can be compared with the one in the composer.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
