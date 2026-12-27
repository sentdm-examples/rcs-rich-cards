import type { RouteLabel } from '@/lib/client/types';

const STATUS_TONE: Record<string, string> = {
  DELIVERED: 'good',
  READ: 'good',
  FAILED: 'bad',
  BLOCKED: 'bad',
  FILTERED: 'bad',
  CANCELLED: 'bad',
  REJECTED: 'bad',
  UNCERTAIN: 'warn',
  PREPARED: 'warn',
  SIMULATED: 'warn',
  QUEUED: 'info',
  ROUTED: 'info',
  SENT: 'info',
  SCHEDULED: 'info',
  APPROVED: 'good',
  ACTIVE: 'good',
  PENDING: 'warn',
  PENDING_REVIEW: 'warn',
  PROVISIONING: 'warn',
  ACTION_NEEDED: 'bad',
  DRAFT: 'warn',
  PAUSED: 'bad',
  DISABLED: 'bad',
  REVOKED: 'bad',
};

export function StatusChip({ status }: { status: string }) {
  return (
    <span className={`pill ${STATUS_TONE[status] ?? ''}`.trim()} data-testid="status">
      {status.replace(/_/g, ' ')}
    </span>
  );
}

const ROUTE: Record<RouteLabel, { text: string; className: string; title: string }> = {
  rcs: { text: 'RCS', className: 'chan chan-rcs', title: 'Delivered as RCS text with chips' },
  sms: { text: 'SMS', className: 'chan', title: 'Sent as SMS text' },
  'sms-fallback': { text: 'SMS fallback', className: 'chan chan-fallback', title: 'Automatic routing used SMS because RCS did not deliver' },
  pending: { text: 'Route pending', className: 'chan', title: 'Sent has not chosen a channel yet' },
  simulated: { text: 'Sandbox', className: 'chan', title: 'Sent checked the request and sent nothing' },
};

export function RouteChip({ route }: { route: RouteLabel }) {
  const entry = ROUTE[route];
  return (
    <span className={entry.className} title={entry.title} data-testid="route">
      {entry.text}
    </span>
  );
}
