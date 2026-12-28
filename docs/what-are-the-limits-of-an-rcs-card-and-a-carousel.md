# What are the limits of an RCS card and a carousel?

In the RCS standard a carousel holds 2 to 10 rich cards. Sent does not send rich cards today: it delivers RCS as text with up to four suggestion chips, so the limits that apply are the ones Sent enforces on a template, and `validate` in this library checks every one of them before you publish.

## The limits this library checks

| What | Limit | Where it comes from |
| --- | --- | --- |
| Cards in a carousel | 2 to 10 | the RCS platform, as the [Sent glossary](https://docs.sent.dm/reference/glossary#carousel-card-rcs) states it |
| Header (the card or carousel title) | 60 characters, one variable | [Sent template definition](https://docs.sent.dm/reference/api/template-definition#content-rules-and-limits) |
| Footer | 60 characters | the same page |
| RCS text | 3072 characters | the same page |
| SMS text | 1024 characters | the same page |
| Actions on a message | 10 | the same page |
| Suggestion chips shown on RCS | the first 4 actions | [Sent templates](https://docs.sent.dm/start/concepts/templates) and [RCS best practices](https://docs.sent.dm/start/guides/message-best-practices#rcs-best-practices) |
| Chip or button label | 25 characters | the same pages |
| Link buttons | 2 | the template definition page |
| Call buttons | 1 | the template definition page |
| Button address | 2000 characters | the template definition page |
| Template name | 255 characters | the template definition page |

Characters are counted as UTF-16 code units, so most emoji count as 2, and a `{{placeholder}}` counts as written. The values live in [`src/limits.ts`](../src/limits.ts), each with the docs page it comes from, and [`src/validate.ts`](../src/validate.ts) turns them into errors and warnings.

## Check a definition

```ts
import { defineCarousel, hasErrors, validate } from 'rcs-rich-cards';

const carousel = defineCarousel({
  name: 'Spring menu',
  title: 'Spring menu',
  cards: [{ title: 'Soup', description: 'Leek and potato, served hot.', action: { type: 'reply', label: 'Order soup' } }],
});

const issues = validate(carousel);
console.log(hasErrors(issues), issues.map((issue) => `${issue.path} ${issue.rule}`));
```

This one has a single card, so `validate` reports `cards-count`, and so it does for eleven cards. The header, the footer and a chip label are static text: no line break, no emoji and none of the formatting characters `*`, `_` and `~`. An action beyond the fourth is a warning, not an error: it is written into the text, and a person answers it by typing its word.

## What the limits mean for a card

A card has no limit of its own beyond the text and the chips: its title is the header, so it is held to 60 characters, and its description is part of the text. A carousel is one text with numbered cards, so its cards share the 3072 characters of the RCS text and the 1024 of the SMS text.

The pages that follow go further: [How do I build a carousel?](how-do-i-build-a-carousel.md), [How do I send an RCS card?](how-do-i-send-an-rcs-card.md) and [Limitations](limitations.md).
