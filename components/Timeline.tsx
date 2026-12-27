'use client';

import type { TimelineItem } from '@/lib/client/types';
import { channelName, dollars, formatPhone, formatTime, whyText } from '@/lib/client/format';
import { useTask } from '@/lib/client/hooks';
import { api } from '@/lib/client/api';
import { RouteChip, StatusChip } from './Chips';
import { Empty, ErrorNote } from './Feedback';

const FINAL = new Set(['DELIVERED', 'READ', 'FILTERED', 'BLOCKED', 'CANCELLED', 'SIMULATED']);

function Item({ item, onChanged }: { item: TimelineItem; onChanged: () => void }) {
  const retry = useTask();
  const check = useTask();
  const route = item.attempts.length > 1 ? `${item.attempts.map(channelName).join(' then ')}` : null;
  const why = whyText(item.reason, item.help);

  return (
    <li className="tl-item" data-testid="timeline-item" data-route={item.route} data-status={item.status}>
      <div className="tl-top">
        <strong>{item.templateName}</strong>
        <span className="muted">to {formatPhone(item.to)}</span>
        <time className="muted" dateTime={item.createdAt}>
          {formatTime(item.createdAt)}
        </time>
      </div>
      <div className="tl-chips">
        <StatusChip status={item.status} />
        <RouteChip route={item.route} />
        {route && (
          <span className="badge" data-testid="attempts" title="Sent rerouted the message under the same id">
            Tried {route}
          </span>
        )}
        {item.price !== null && (
          <span className="badge" data-testid="price" title="What Sent charged, from the message.charged webhook">
            {dollars(item.price)}
          </span>
        )}
        {item.reasonCode && <span className="code-chip">{item.reasonCode}</span>}
      </div>
      {(why.reason || why.help) && (
        <p className="msg-why">
          {why.reason}
          {why.help && why.reason ? <span className="muted"> {why.help}</span> : why.help}
        </p>
      )}
      {item.body && (
        <details className="more-fields">
          <summary>Text delivered</summary>
          <p className="msg-body" data-testid="delivered-text">
            {item.body}
          </p>
        </details>
      )}
      <div className="tl-actions">
        {item.retryable && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={retry.pending} onClick={() => void retry.run(() => api(`/api/sends/${item.sendId}/retry`, { method: 'POST' })).then(onChanged)}>
            Retry with the same key
          </button>
        )}
        {item.messageId && !item.simulated && !FINAL.has(item.status) && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={check.pending} onClick={() => void check.run(() => api(`/api/messages/${item.messageId}/refresh`, { method: 'POST' })).then(onChanged)}>
            Check with Sent
          </button>
        )}
      </div>
      <ErrorNote error={retry.error ?? check.error} />
    </li>
  );
}

export function Timeline({ items, onChanged }: { items: TimelineItem[]; onChanged: () => void }) {
  return (
    <section className="panel" aria-labelledby="timeline-title" data-testid="timeline">
      <div className="section-title">
        <h2 id="timeline-title">Message timeline</h2>
        <span className="muted">{items.length} {items.length === 1 ? 'message' : 'messages'}</span>
      </div>
      {items.length === 0 ? (
        <Empty title="Nothing sent yet">Create the template, enter a number and send. Each status Sent reports arrives here as a signed webhook.</Empty>
      ) : (
        <ul className="tl-list">
          {items.map((item) => (
            <Item key={item.id} item={item} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </section>
  );
}
