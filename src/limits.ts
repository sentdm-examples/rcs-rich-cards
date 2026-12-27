// The limits this library enforces, each with the page of the Sent docs it comes from. Counting is the one the docs describe: every UTF-16
// code unit is one character, `{{...}}` placeholders are counted unsubstituted, and most emoji count as 2.

export const LIMITS = {
  // https://docs.sent.dm/reference/api/template-definition#content-rules-and-limits
  headerChars: 60,
  footerChars: 60,
  headerVariables: 1,
  bodyChars: 1024,
  rcsBodyChars: 3072,
  templateButtons: 10,
  buttonLabelChars: 25,
  buttonUrlChars: 2000,
  urlButtons: 2,
  phoneButtons: 1,
  quickReplyButtons: 10,
  templateNameChars: 255,
  // https://docs.sent.dm/start/concepts/templates and https://docs.sent.dm/start/guides/message-best-practices#rcs-best-practices
  // Sent maps the first four template buttons to RCS suggestion chips and truncates a chip label to 25 characters.
  rcsChips: 4,
  // https://docs.sent.dm/reference/glossary#carousel-card-rcs: a carousel holds up to 10 rich cards, a cap of the RCS platform specification.
  carouselMinCards: 2,
  carouselMaxCards: 10,
  // https://docs.sent.dm/start/concepts/sms-encoding-and-length
  smsGsmSingle: 160,
  smsGsmSegment: 153,
  smsUcs2Single: 70,
  smsUcs2Segment: 67,
  // https://docs.sent.dm/reference/api/messages/SentDmServicesEndpointsCustomerAPIv3MessagesSendMessageV3Endpoint
  idempotencyKeyMax: 255,
  // https://docs.sent.dm/start/webhooks/event-types: the body of a message event is truncated at 3072 characters.
  webhookBodyChars: 3072,
} as const;

// https://docs.sent.dm/reference/two-way-messaging#default-keywords: Sent answers these words itself, so a reply keyword may not be one of them.
export const RESERVED_KEYWORDS: readonly string[] = ['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END', 'START', 'UNSTOP', 'SUBSCRIBE', 'HELP', 'INFO'];
export const OPT_OUT_KEYWORDS: readonly string[] = ['STOP', 'CANCEL', 'UNSUBSCRIBE', 'QUIT', 'END'];
export const OPT_IN_KEYWORDS: readonly string[] = ['START', 'UNSTOP', 'SUBSCRIBE'];
