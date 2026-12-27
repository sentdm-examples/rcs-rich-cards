'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/client/api';
import { useTask } from '@/lib/client/hooks';
import { normalizePhone } from '@/src/phone';
import { Radios, TextField } from './Field';
import { ErrorNote } from './Feedback';

// Controls of the local stand in for Sent: switch the RCS agent, make the next RCS attempt fail, and answer as the recipient. They call /api/demo/*, which
// exists only when DEMO_CONTROLS is true and SENT_BASE_URL points at the mock. The presentation view leaves them out.
export function DevTools({ chips, account, onChanged }: { chips: string[]; account: 'capable' | 'unavailable' | null; onChanged: () => void }) {
  // The radio shows what GET /v3/channels reports, so a reload or a second tab never shows the other mode than the account is in.
  const [agent, setAgent] = useState<'capable' | 'unavailable'>(account ?? 'capable');
  useEffect(() => {
    if (account !== null) setAgent(account);
  }, [account]);
  const [from, setFrom] = useState('+12125550142');
  const [text, setText] = useState('');
  const mode = useTask();
  const reroute = useTask();
  const reply = useTask();
  const number = normalizePhone(from);

  const post = (path: string, body: unknown) => api(path, { method: 'POST', body });

  return (
    <details className="panel devtools" open data-testid="devtools">
      <summary>Developer tools for the local stand in for Sent</summary>
      <div className="stack">
        <Radios
          legend="RCS agent of the account"
          name="agent"
          value={agent}
          options={[
            { value: 'capable', label: 'Active', hint: 'GET /v3/channels reports the agent as ACTIVE' },
            { value: 'unavailable', label: 'Not set up', hint: 'GET /v3/channels reports rcs as null' },
          ]}
          onChange={(next) => {
            const before = agent;
            setAgent(next);
            void mode.run(() => post('/api/demo/mode', { rcs: next })).then((result) => {
              if (!result.ok) setAgent(account ?? before);
              onChanged();
            });
          }}
        />
        <div className="actions">
          <button type="button" className="btn btn-ghost btn-sm" disabled={reroute.pending} onClick={() => void reroute.run(() => post('/api/demo/reroute', {}))}>
            Fail the next RCS attempt
          </button>
        </div>
        <fieldset className="actions-field">
          <legend>Answer as the recipient</legend>
          <TextField label="From number" type="tel" inputMode="tel" value={from} onChange={setFrom} />
          <TextField label="Reply text" value={text} onChange={setText} maxLength={200} testId="reply-text-input" />
          <div className="actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={reply.pending || !number || text.trim() === ''} onClick={() => void reply.run(() => post('/api/demo/inbound', { from: number, text, channel: 'rcs' })).then(onChanged)}>
              Send the reply
            </button>
            {chips.map((label) => (
              <button key={label} type="button" className="btn btn-ghost btn-sm" disabled={reply.pending || !number} onClick={() => void reply.run(() => post('/api/demo/inbound', { from: number, text: label, channel: 'rcs' })).then(onChanged)}>
                Tap {label}
              </button>
            ))}
            <button type="button" className="btn btn-ghost btn-sm" disabled={reply.pending || !number} onClick={() => void reply.run(() => post('/api/demo/inbound', { from: number, text: 'STOP', channel: 'rcs' })).then(onChanged)}>
              Tap STOP
            </button>
          </div>
        </fieldset>
        <ErrorNote error={mode.error ?? reroute.error ?? reply.error} />
      </div>
    </details>
  );
}
