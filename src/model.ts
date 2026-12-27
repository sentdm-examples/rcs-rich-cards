// One definition of a message, written once and composed for RCS and for SMS. A card is a title, a description, an optional picture and up to ten
// actions. A carousel is a title, an optional introduction and two to ten cards that each carry one action.

export interface ReplyAction {
  type: 'reply';
  // The suggestion chip label on RCS. Static text of at most 25 characters.
  label: string;
  // The word a person types on SMS, where no chip exists. Optional: it is derived from the label.
  keyword?: string;
}

export interface UrlAction {
  type: 'url';
  label: string;
  url: string;
}

export interface CallAction {
  type: 'call';
  label: string;
  // International format, for example +12125550142.
  phone: string;
}

export type Action = ReplyAction | UrlAction | CallAction;

export interface Picture {
  url: string;
  alt: string;
}

export interface Card {
  kind: 'card';
  // The display name of the Sent template.
  name: string;
  // Sent prepends it to the text on RCS (the header). On SMS it is the first line of the text.
  title: string;
  // The body. `{{name}}` is a variable that a send fills in.
  description: string;
  picture?: Picture;
  // Sent appends it to the text on RCS (the footer). On SMS it is the last line of the text.
  footer?: string;
  actions: Action[];
  // The variables of the card and a sample value for each, used for the preview and for review.
  variables?: Record<string, string>;
  category?: 'UTILITY' | 'MARKETING';
  language?: string;
}

export interface CarouselCard {
  title: string;
  description: string;
  picture?: Picture;
  action?: Action;
}

export interface Carousel {
  kind: 'carousel';
  name: string;
  title: string;
  intro?: string;
  cards: CarouselCard[];
  footer?: string;
  variables?: Record<string, string>;
  category?: 'UTILITY' | 'MARKETING';
  language?: string;
}

export type RichMessage = Card | Carousel;

export type Severity = 'error' | 'warning';

export interface Issue {
  severity: Severity;
  // A JSON path such as `actions[1].label`, or `` for the message as a whole.
  path: string;
  // A stable code, such as `label-too-long`.
  rule: string;
  message: string;
}

export const defineCard = (card: Omit<Card, 'kind'>): Card => ({ kind: 'card', ...card });
export const defineCarousel = (carousel: Omit<Carousel, 'kind'>): Carousel => ({ kind: 'carousel', ...carousel });
