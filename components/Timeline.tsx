'use client';

import type { TimelineItem } from '@/lib/client/types';
import { channelName, dollars, formatPhone, formatTime, whyText } from '@/lib/client/format';
import { useEffect, useRef } from 'react';
import { useTask } from '@/lib/client/hooks';
import { api } from '@/lib/client/api';
import { RouteChip, StatusChip } from './Chips';
import { Empty, ErrorNote } from './Feedback';

const FINAL = new Set(['DELIVERED', 'READ', 'FILTERED', 'BLOCKED', 'CANCELLED', 'SIMULATED']);
// The statuses after which Sent holds a price.
const PRICED = ['SENT', 'DELIVERED', 'READ', 'FAILED'];
// A webhook that does not subscribe to message.charged (it is opt in) carries no price, and Sent may bill a moment after the delivery. So a recent message with no price
// is read from Sent a few times, 4, 15 and 45 seconds after it was first seen without one, and each message is tried at most three times per page load.
const PRICE_DELAYS_MS = [4_000, 15_000, 45_000];
const PRICE_WINDOW_MS = 10 * 60_000;
const priceTries = new Map<string, number>();

function useReadPrice(item: TimelineItem, onChanged: () => void) {
  const id = item.messageId;
  const waiting = id !== null && !item.simulated && item.price === null && PRICED.includes(item.status) && Date.now() - Date.parse(item.statusAt) < PRICE_WINDOW_MS;
  const changed = useRef(onChanged);
  changed.current = onChanged;
  useEffect(() => {
    if (!waiting || id === null) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const done = priceTries.get(id) ?? 0;
      if (stopped || done >= PRICE_DELAYS_MS.length) return;
      timer = setTimeout(async () => {
        priceTries.set(id, done + 1);
        await api(`/api/messages/${id}/refresh`, { method: 'POST' }).catch(() => undefined);
        if (stopped) return;
        changed.current();
        next();
      }, PRICE_DELAYS_MS[done]);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, id]);
}

function Item({ item, onChanged }: { item: TimelineItem; onChanged: () => void }) {
  const retry = useTask();
  const check = useTask();
  useReadPrice(item, onChanged);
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
          <span className="badge" data-testid="price" title="What Sent charged, from the message.charged webhook or from Sent's record of the message">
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
        {item.messageId && !item.simulated && (!FINAL.has(item.status) || (item.price === null && PRICED.includes(item.status))) && (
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
