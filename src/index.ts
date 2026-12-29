// The public surface of the library. Write a definition, validate it, compose it for Sent, preview both channels, send it once, and read what comes back.

export { type Capability, expectedRoute, parseChannels, parseContact, type RcsAgent, type RcsState, type Recipient, type Route, UNKNOWN_RECIPIENT } from './capability.ts';
export {
  buildSendRequest,
  type ChannelMode,
  type ComposeOptions,
  compose,
  type Composition,
  DEFAULT_OPT_OUT_LINE,
  deriveKeyword,
  type ResolvedAction,
  resolveActions,
  type SendRequest,
  type TemplateDefinitionJson,
  type TemplatePayload,
  toTemplatePayload,
  valuesFor,
} from './compose.ts';
export { ApiError, errorMessage, reasonHelp, SentApiError } from './errors.ts';
export { EXAMPLES, reminderCard, roastsCarousel, shippedCard } from './examples.ts';
export { type ChargedEvent, type ConsentEvent, parseEvent, type ReceivedEvent, type SentEvent, type StatusEvent, type TemplateEvent } from './events.ts';
export { applyEvent, observe, type Outcome } from './ingest.ts';
export { LIMITS, OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS, RESERVED_KEYWORDS } from './limits.ts';
export { type Action, type CallAction, type Card, type CarouselCard, type Carousel, defineCard, defineCarousel, type Issue, type Picture, type ReplyAction, type RichMessage, type Severity, type UrlAction } from './model.ts';
export { parseDefinition } from './parse.ts';
export { countryOf, normalizePhone } from './phone.ts';
export { type Chip, type RcsRendering, renderRcs, renderSms, type SmsRendering } from './render.ts';
export { isOptInText, isOptOutText, matchReply, type ReplyMatch } from './replies.ts';
export { createSender, readMissingPrice, type SendInput, type Sender, type SenderDeps, ValidationFailed } from './send.ts';
export { createSent, type MessageView, type Sent, type SendResponse, type SentOptions, type TemplateView } from './sent.ts';
export { REPLAY_WINDOW_SECONDS, type SignatureHeaders, signPayload, verifySignature, webhookHeaders } from './signature.ts';
export {
  advanceStatus,
  createMemoryStore,
  isSendable,
  type MessageRecord,
  type OptOutRecord,
  type ReplyRecord,
  type SendRecord,
  type SendState,
  type Store,
  type StoreOps,
  type TemplateRecord,
} from './store.ts';
export { type SmsLength, smsLength } from './text.ts';
export { hasErrors, validate } from './validate.ts';
export { createAccountId, createWebhook, type WebhookDeps } from './webhook.ts';
