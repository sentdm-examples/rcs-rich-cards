'use client';

import type { CapabilityView } from '@/lib/client/types';
import { formatTime } from '@/lib/client/format';
import { StatusChip } from './Chips';

const RCS_HEADLINE: Record<CapabilityView['rcs']['state'], string> = {
  active: 'The RCS agent is active. Cards can go out as RCS.',
  missing: 'This account has no RCS agent. Every card goes out as its SMS text.',
  pending: 'The RCS agent is with the carriers for review. Cards go out as SMS until it is active.',
  provisioning: 'The RCS agent is being set up. Cards go out as SMS until it is active.',
  'action-needed': 'The RCS agent needs something from you. Cards go out as SMS until it is active.',
  unknown: 'Sent reported an RCS status this console does not know. Cards go out as SMS until it says ACTIVE.',
};

export function CapabilityPanel({ capability, onRefresh, busy }: { capability: CapabilityView | null; onRefresh: () => void; busy: boolean }) {
  return (
    <section className="panel" aria-labelledby="capability-title" data-testid="capability">
      <div className="section-title">
        <h2 id="capability-title">Channels</h2>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={busy}>
          Check again
        </button>
      </div>
      {capability === null ? (
        <p className="muted" role="status">
          Reading GET /v3/channels
        </p>
      ) : capability.error ? (
        <p className="error-note" role="alert">
          <strong>Sent did not answer GET /v3/channels.</strong>
          <span>{capability.error}</span>
        </p>
      ) : (
        <>
          <dl className="details">
            <div>
              <dt>RCS agent</dt>
              <dd data-testid="rcs-state">{capability.rcs.state === 'missing' ? <span className="pill warn">Not set up</span> : <StatusChip status={capability.rcs.status ?? 'UNKNOWN'} />}</dd>
            </div>
            <div>
              <dt>SMS markets</dt>
              <dd data-testid="sms-state">
                {capability.sms.active} of {capability.sms.total} active
              </dd>
            </div>
          </dl>
          <p className={capability.rcs.state === 'active' ? 'notice good' : 'notice'} data-testid="rcs-headline">
            <strong>{RCS_HEADLINE[capability.rcs.state]}</strong>
            {capability.rcs.reason && (
              <span>
                {capability.rcs.reasonCode ? `${capability.rcs.reasonCode}: ` : ''}
                {capability.rcs.reason}
              </span>
            )}
            {capability.rcs.state === 'missing' && <span>Ask for an agent in the Sent dashboard, or with POST /v3/channels/rcs. Carriers approve it, and GET /v3/channels reports it as ACTIVE once it is live.</span>}
          </p>
          <p className="muted">Checked at {formatTime(capability.checkedAt)}</p>
        </>
      )}
    </section>
  );
}
