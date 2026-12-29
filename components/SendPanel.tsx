'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/client/api';
import { useTask } from '@/lib/client/hooks';
import type { ChannelMode, RecipientView, TemplateRow } from '@/lib/client/types';
import type { RichMessage } from '@/src/model';
import { normalizePhone } from '@/src/phone';
import { StatusChip } from './Chips';
import { canonical, ownValue } from './editor';
import { Radios, TextField } from './Field';
import { ErrorNote } from './Feedback';

interface Props {
  message: RichMessage;
  hasErrors: boolean;
  names: string[];
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  templates: TemplateRow[];
  sandbox: boolean;
  onChanged: () => void;
  // Changes whenever the capability panel is read again, so the route prediction is read again too.
  capabilityStamp: string;
}

const MODES: { value: ChannelMode; label: string; hint: string }[] = [
  { value: 'auto', label: 'Automatic: RCS, then SMS', hint: 'Leaves channel out, so Sent falls back to SMS when RCS cannot deliver' },
  { value: 'rcs', label: 'RCS only', hint: 'Pins the send to RCS. It fails when RCS cannot deliver and never falls back' },
  { value: 'sms', label: 'SMS only', hint: 'Pins the send to SMS and sends the readable text' },
];

const words = (status: string) => status.toLowerCase().replace(/_/g, ' ');

// One line for what a person can do with the template now.
function templateLine(template: TemplateRow): string {
  if (template.stopped) return `Sent does not send this template while it is ${words(template.status)}.`;
  if (template.channels.length > 0) return `Approved on ${template.channels.map((channel) => channel.toUpperCase()).join(', ')}`;
  // Sent can approve a template as a whole, with no channel named, so the status is the only word of it.
  if (template.ready) return 'Approved by Sent';
  return template.declined.length > 0 ? 'No channel has approved it.' : 'Waiting for review';
}

// What Sent said about a decision that was not an approval, with the channel it is about.
function declinedLine(entry: TemplateRow['declined'][number]): string {
  const text = `${entry.channel === null ? 'The template' : entry.channel.toUpperCase()}: ${words(entry.status)}${entry.reason ? `. ${entry.reason}` : ''}`;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function SendPanel({ message, hasErrors, names, values, onValues, templates, sandbox, onChanged, capabilityStamp }: Props) {
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState<ChannelMode>('auto');
  const [recipient, setRecipient] = useState<RecipientView | null>(null);
  const [lookupError, setLookupError] = useState<unknown>(null);
  const [outcome, setOutcome] = useState<{ tone: 'good' | 'warn' | 'bad'; text: string } | null>(null);
  const publish = useTask();
  const refresh = useTask();
  const send = useTask();
  const lookup = useTask();
  // One id names one logical send. It is kept while the answer of a send is lost, so pressing the button again cannot send twice, and it changes
  // as soon as the template, the number, the mode or a value changes, because that is another send.
  const request = useRef<{ key: string; id: string }>({ key: '', id: crypto.randomUUID() });

  const template = templates.find((entry) => canonical(entry.definition) === canonical(message)) ?? null;
  const normalized = normalizePhone(phone);
  const phoneError = phone.trim() !== '' && normalized === null ? 'Write the number in international format, such as +12125550142.' : undefined;
  const canSend = template?.ready === true && normalized !== null && !hasErrors && !send.pending;

  // The prediction is read again when the number, the mode or the account's channels change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the lookup task object changes on every render and must not restart the effect
  useEffect(() => {
    if (normalized === null) {
      setRecipient(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      void lookup.run(() => api<RecipientView>(`/api/recipient?phone=${encodeURIComponent(normalized)}&mode=${mode}`)).then((result) => {
        if (result.ok) {
          setRecipient(result.value);
          setLookupError(null);
        } else setLookupError('failed');
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [normalized, mode, capabilityStamp]);

  async function createTemplate() {
    setOutcome(null);
    const result = await publish.run(() => api<TemplateRow>('/api/templates', { method: 'POST', body: { definition: message } }));
    if (result.ok) onChanged();
  }

  async function checkStatus() {
    if (!template) return;
    const result = await refresh.run(() => api<TemplateRow>(`/api/templates/${template.id}/refresh`, { method: 'POST' }));
    if (result.ok) onChanged();
  }

  async function submit() {
    if (!template || !normalized) return;
    setOutcome(null);
    const key = JSON.stringify([template.id, normalized, mode, names.map((name) => ownValue(values, name) ?? '')]);
    if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
    const requestId = request.current.id;
    const result = await send.run(() =>
      api<{ sendId: string; state: string; error: string | null; retryable: boolean; simulated: boolean }>('/api/sends', {
        method: 'POST',
        body: { requestId, templateId: template.id, to: normalized, mode, values },
      }),
    );
    if (!result.ok) return;
    request.current = { key: '', id: crypto.randomUUID() };
    const sent = result.value;
    if (sent.state === 'accepted') setOutcome({ tone: 'good', text: sent.simulated ? 'Sent checked the request and delivered nothing, because sandbox mode is on.' : 'Sent accepted the send. The timeline shows each step.' });
    else if (sent.state === 'uncertain') setOutcome({ tone: 'warn', text: `The outcome is unknown. ${sent.error ?? ''} Retry it from the timeline: the retry reuses the same key, so it cannot send twice.` });
    else setOutcome({ tone: 'bad', text: sent.error ?? 'Sent refused the send.' });
    onChanged();
  }

  return (
    <section className="panel" aria-labelledby="send-title" data-testid="send-panel">
      <h2 id="send-title">Send</h2>
      {sandbox && <p className="sandbox-note">Sandbox mode is on: Sent checks each request and delivers nothing.</p>}

      <div className="stack">
        <div className="template-state" data-testid="template-state">
          <h3>Template</h3>
          {template ? (
            <>
              <p>
                <StatusChip status={template.status} /> <span>{templateLine(template)}</span>
              </p>
              {template.declined.length > 0 && (
                <ul className="notes-list" data-testid="template-declined">
                  {template.declined.map((entry) => (
                    <li key={entry.channel ?? 'template'}>{declinedLine(entry)}</li>
                  ))}
                </ul>
              )}
              {!template.ready && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void checkStatus()} disabled={refresh.pending}>
                  Check status
                </button>
              )}
            </>
          ) : (
            <>
              <p className="muted">{message.kind === 'card' ? 'This card' : 'This carousel'} is not a template in Sent yet. Sent reviews a template for each channel before it can be sent.</p>
              <button type="button" className="btn btn-primary" onClick={() => void createTemplate()} disabled={hasErrors || publish.pending} aria-busy={publish.pending} data-testid="create-template">
                {publish.pending ? (sandbox ? 'Checking the template' : 'Creating the template') : sandbox ? 'Check the template with Sent' : 'Create the template and submit it for review'}
              </button>
              {hasErrors && <small className="muted">Fix the errors above first.</small>}
            </>
          )}
          <ErrorNote error={publish.error ?? refresh.error} />
        </div>

        <TextField label="Recipient number" type="tel" inputMode="tel" autoComplete="off" value={phone} onChange={setPhone} placeholder="+12125550142" error={phoneError} hint="International format" testId="recipient" />
        {lookup.pending && (
          <p className="muted" role="status">
            Asking Sent about this number
          </p>
        )}
        {lookupError !== null && lookup.error !== null && <ErrorNote error={lookup.error} />}
        {recipient && (
          <div className={`notice${recipient.route.expect === 'refused' ? ' bad' : ''}`} data-testid="recipient-result">
            <strong>
              {recipient.known ? `Sent lists ${recipient.availableChannels.length > 0 ? recipient.availableChannels.map((channel) => channel.toUpperCase()).join(' and ') : 'no channels'} for this number.` : 'Sent has not met this number yet. It learns the channels the first time it sends to it.'}
            </strong>
            <span data-testid="route-prediction">{recipient.route.reason}</span>
          </div>
        )}

        <Radios legend="Delivery" name="mode" value={mode} options={MODES} onChange={setMode} />

        {names.length > 0 && (
          <fieldset className="actions-field">
            <legend>Values for this send</legend>
            <div className="row-grid">
              {names.map((name) => (
                <TextField key={name} label={`Value for ${name}`} value={ownValue(values, name) ?? ''} onChange={(value) => onValues({ ...values, [name]: value })} />
              ))}
            </div>
          </fieldset>
        )}

        <div className="form-foot">
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={!canSend} aria-busy={send.pending} data-testid="send">
            {send.pending ? 'Sending' : message.kind === 'card' ? 'Send the card' : 'Send the carousel'}
          </button>
          <small className="muted">A send carries an idempotency key, so pressing the button twice sends once.</small>
        </div>
        {template && !template.ready && <p className="muted">The template can be sent once Sent has approved it on a channel.</p>}
        <ErrorNote error={send.error} />
        {outcome && (
          <p className={`notice ${outcome.tone}`} role="status" data-testid="send-outcome">
            {outcome.text}
          </p>
        )}
      </div>
    </section>
  );
}
