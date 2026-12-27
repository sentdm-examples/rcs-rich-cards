'use client';

import { toTemplatePayload } from '@/src/compose';
import type { RichMessage } from '@/src/model';
import { renderRcs, renderSms } from '@/src/render';

interface Props {
  message: RichMessage;
  values: Record<string, string>;
  brandName: string;
}

// What the recipient sees, from the same functions the library uses to compose the template: the RCS text with its header, footer and chips, and the SMS text that
// goes out when RCS cannot deliver.
export function Preview({ message, values, brandName }: Props) {
  const rcs = renderRcs(message, values);
  const sms = renderSms(message, values);
  const payload = toTemplatePayload(message);

  return (
    <div className="stack" data-testid="preview">
      <div className="phones">
        <section className="phone" aria-labelledby="rcs-preview-title" data-testid="rcs-preview">
          <h3 id="rcs-preview-title">RCS</h3>
          <div className="phone-screen">
            <p className="sender">{brandName}</p>
            <div className="bubble in">
              {rcs.header && (
                <p className="msg-header" data-testid="rcs-header">
                  {rcs.header}
                </p>
              )}
              <p className="msg-body" data-testid="rcs-text">
                {rcs.text}
              </p>
              {rcs.footer && (
                <p className="msg-footer" data-testid="rcs-footer">
                  {rcs.footer}
                </p>
              )}
            </div>
            <ul className="chips" aria-label="Suggestion chips">
              {rcs.chips.map((chip, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: chips are a derived list that is rebuilt on every render, and two chips can share a label while a draft is being edited
                <li key={index} className={`chip chip-${chip.kind}`} data-testid="chip">
                  {chip.label}
                  {chip.kind !== 'reply' && <span className="sr-only"> ({chip.kind === 'url' ? 'opens a link' : 'dials a number'})</span>}
                </li>
              ))}
              <li className="chip chip-stop" data-testid="stop-chip" title="Sent adds this chip to every RCS message">
                STOP
              </li>
            </ul>
          </div>
        </section>

        <section className="phone" aria-labelledby="sms-preview-title" data-testid="sms-preview">
          <h3 id="sms-preview-title">SMS fallback</h3>
          <div className="phone-screen">
            <p className="sender">{brandName}</p>
            <div className="bubble in">
              <p className="msg-body" data-testid="sms-text">
                {sms.text}
              </p>
            </div>
            <p className={`counter${sms.segments > 1 ? ' over' : ''}`} data-testid="sms-counter">
              {sms.encoding}, {sms.units} characters, {sms.segments} {sms.segments === 1 ? 'segment' : 'segments'}
            </p>
          </div>
        </section>
      </div>

      <ul className="notes-list">
        {rcs.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
      </ul>

      <details className="more-fields">
        <summary>Template request body</summary>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable block needs a tab stop so that the keyboard can scroll it */}
        <pre className="code" data-testid="payload" tabIndex={0}>
          {JSON.stringify(payload, null, 2)}
        </pre>
      </details>
    </div>
  );
}
