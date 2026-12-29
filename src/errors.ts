// What a person should do about the codes this library meets. The codes and their meaning are in Sent's error catalog
// (https://docs.sent.dm/reference/api/error-catalog) and in the `reason_code` of a message and of the message webhooks.

const REASON_HELP: Record<string, string> = {
  BUSINESS_004: 'The recipient opted out or is on a suppression list. Sent will not deliver to them until they send START.',
  BUSINESS_003: 'The Sent account balance is too low to send. Add funds in the Sent dashboard.',
  BUSINESS_005: 'The template is not approved yet. Check its status and wait for the review, or send it on SMS meanwhile.',
  BUSINESS_012: 'The template is approved, but not on the channel this send is pinned to. Choose automatic routing, or wait until the template is approved on that channel.',
  BUSINESS_020: 'The account has reached its onboarding message limit. Complete the next onboarding step in the Sent dashboard.',
  BUSINESS_032: 'Sending is paused because the account has no payment method. Add one in the Sent dashboard.',
  CONFLICT_001: 'Sent is still processing a request with this key. Retry with the same key and the same request.',
  CONFLICT_005: 'This idempotency key was already used for a different request. Stop and make a new send.',
  DELIVERY_001: 'An internal routing or processing error stopped the message before it reached a carrier, or the network could not accept its content. Check the content and send again.',
  DELIVERY_003: 'The account has no sender set up for this destination on this channel. Add the market, or send on another channel.',
  DELIVERY_004: 'Sending to this destination is not allowed right now. Check the market status with GET /v3/channels.',
  DELIVERY_005: 'No route is available: the destination network or region is not provisioned for this sender.',
  DELIVERY_006: "The channel's content policy blocked the text, links or media. Revise the content and send again.",
  DELIVERY_007: 'The recipient is not on this channel: no RCS capable handset. Use automatic routing so Sent can fall back to SMS.',
  DELIVERY_010: 'The message could not be delivered: the line or handset cannot receive it, or every available channel failed. Treat it as permanent for this recipient.',
  DELIVERY_013: 'The recipient could not be reached: phone off, out of coverage, busy or storage full. Send again later.',
  DELIVERY_014: 'The message expired before it could be delivered. Send again if it still matters.',
  DELIVERY_018: 'The template cannot render on the selected channel. Choose a supported channel.',
  VALIDATION_008: 'A variable value was refused. A value cannot hold a line break, a tab or more than four spaces in a row.',
};

export const reasonHelp = (code: string | null | undefined): string | null => (code && REASON_HELP[code]) || null;

// The text of an error. A connection that fails on both addresses of `localhost` is an AggregateError with an empty message, and the startup message said
// "Cannot open the database at DATABASE_URL: ." about it, so an error with no message gives the messages of its causes, or its code or name.
export function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message) return error.message;
  if (error instanceof AggregateError && error.errors.length > 0) return [...new Set(error.errors.map(errorMessage))].join('; ');
  return 'code' in error && typeof error.code === 'string' && error.code ? error.code : error.name;
}

export class SentApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: {
      code?: string | undefined;
      requestId?: string | undefined;
      // The whole seconds of a Retry-After header, when it is an integer.
      retryAfterSeconds?: number | undefined;
      // True when the request may have reached Sent: a timeout, a lost connection, a 409 or a 5xx. Status 0 is a request that never got an answer.
      uncertain?: boolean | undefined;
    } = {},
  ) {
    super(message);
  }

  get code(): string | undefined {
    return this.details.code;
  }

  get uncertain(): boolean {
    return this.details.uncertain === true;
  }

  fix(): string | null {
    return reasonHelp(this.details.code);
  }
}

// An error the app raises with the HTTP answer to give. Handlers throw it and the API turns it into a body.
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details: { code?: string; fix?: string } = {},
  ) {
    super(message);
  }
}
