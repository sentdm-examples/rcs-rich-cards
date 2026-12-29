import type { ChannelMode } from '../../src/compose.ts';
import type { Issue, RichMessage } from '../../src/model.ts';
import type { SendState } from '../../src/store.ts';

export type { ChannelMode, Issue, RichMessage, SendState };

export interface PublicConfig {
  brandName: string;
  sandbox: boolean;
  // True when SENT_BASE_URL points somewhere else than the real API.
  standIn: boolean;
  // The address Sent should post webhooks to, or null when PUBLIC_BASE_URL is not known.
  webhookUrl: string | null;
  webhookSecretSet: boolean;
  // True when the developer tools may drive the offline mock.
  demo: boolean;
}

export interface CapabilityView {
  checkedAt: string;
  // Set when GET /v3/channels could not be read. The panel says so and the rest of the page keeps working.
  error: string | null;
  rcs: {
    state: 'active' | 'pending' | 'provisioning' | 'action-needed' | 'missing' | 'unknown';
    status: string | null;
    reasonCode: string | null;
    reason: string | null;
    displayName: string | null;
  };
  sms: { active: number; total: number };
}

export interface RecipientView {
  phone: string;
  known: boolean;
  availableChannels: string[];
  defaultChannel: string | null;
  optOut: boolean;
  // Whether Sent lists RCS for the number: null until Sent knows the number.
  rcsListed: boolean | null;
  route: { expect: 'rcs' | 'sms' | 'refused'; reason: string };
}

export interface TemplateRow {
  id: string;
  name: string;
  kind: 'card' | 'carousel';
  status: string;
  channels: string[];
  simulated: boolean;
  // True when a send may go out: the template has an approved channel and Sent has not stopped it, or the creation was simulated.
  ready: boolean;
  // True when Sent has paused, disabled or deleted the template, which no approved channel changes.
  stopped: boolean;
  // The decisions that were not an approval, for one channel or, with a null channel, for the whole template.
  declined: { channel: string | null; status: string; reason: string | null }[];
  sentId: string | null;
  createdAt: string;
  updatedAt: string;
  definition: RichMessage;
}

export type RouteLabel = 'rcs' | 'sms' | 'sms-fallback' | 'pending' | 'simulated';

export interface TimelineItem {
  // The message id once Sent accepted the send, otherwise the send id.
  id: string;
  sendId: string;
  messageId: string | null;
  to: string;
  mode: ChannelMode;
  templateName: string;
  // Sent's status, or the state of the send before Sent accepted it: PREPARED, UNCERTAIN or REJECTED.
  status: string;
  statusAt: string;
  route: RouteLabel;
  channel: string;
  attempts: string[];
  body: string | null;
  reasonCode: string | null;
  reason: string | null;
  help: string | null;
  price: number | null;
  sendState: SendState;
  retryable: boolean;
  error: string | null;
  simulated: boolean;
  createdAt: string;
}

export interface ReplyRow {
  id: string;
  from: string;
  channel: string;
  text: string;
  receivedAt: string;
  templateName: string | null;
  actionLabel: string | null;
  via: 'label' | 'keyword' | null;
  optOut: boolean;
  // The text was START or another word that opts a number back in.
  optIn: boolean;
}

export interface StateView {
  templates: TemplateRow[];
  timeline: TimelineItem[];
  replies: ReplyRow[];
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  fix?: string;
  issues?: Issue[];
}
