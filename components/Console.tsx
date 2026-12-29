'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/client/api';
import { useLoad } from '@/lib/client/hooks';
import type { CapabilityView, PublicConfig, StateView } from '@/lib/client/types';
import { validate } from '@/src/validate';
import { CapabilityPanel } from './CapabilityPanel';
import { Composer } from './Composer';
import { DevTools } from './DevTools';
import { type Draft, exampleDraft, ownValue, toMessage } from './editor';
import { Issues } from './Issues';
import { Preview } from './Preview';
import { ReplyInbox } from './ReplyInbox';
import { SendPanel } from './SendPanel';
import { Timeline } from './Timeline';
import { Topbar } from './Topbar';

const EMPTY: StateView = { templates: [], timeline: [], replies: [] };

export function Console({ present }: { present: boolean }) {
  const config = useLoad<PublicConfig>('/api/config').data;
  const state = useLoad<StateView>('/api/state', 2000);
  const [capability, setCapability] = useState<CapabilityView | null>(null);
  const [capabilityBusy, setCapabilityBusy] = useState(false);
  const [capabilityFailed, setCapabilityFailed] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => exampleDraft('reminder'));
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const message = useMemo(() => toMessage(draft), [draft]);
  const issues = useMemo(() => validate(message), [message]);
  const names = useMemo(() => Object.keys(message.variables ?? {}), [message]);
  const values = useMemo(() => Object.fromEntries(names.map((name) => [name, ownValue(overrides, name) ?? ownValue(message.variables ?? {}, name) ?? ''])), [names, overrides, message]);
  const hasErrors = issues.some((issue) => issue.severity === 'error');

  const readCapability = useCallback(async (force: boolean) => {
    setCapabilityBusy(true);
    try {
      setCapability(await api<CapabilityView>(force ? '/api/channels?refresh=1' : '/api/channels'));
      setCapabilityFailed(false);
    } catch {
      // A failed read leaves the panel as it was, and the page says so. A 401 has already sent the browser to the sign in page.
      setCapabilityFailed(true);
    } finally {
      setCapabilityBusy(false);
    }
  }, []);

  useEffect(() => {
    void readCapability(false);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void readCapability(false);
    }, 8_000);
    return () => clearInterval(timer);
  }, [readCapability]);

  const data = state.data ?? EMPTY;
  const brandName = config?.brandName ?? 'Harbor Coffee Roasters';
  const chips = message.kind === 'card' ? message.actions.filter((action) => action.type === 'reply').map((action) => action.label) : message.cards.flatMap((card) => (card.action?.type === 'reply' ? [card.action.label] : []));

  return (
    <div className={present ? 'app present' : 'app'}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Topbar brandName={brandName} sandbox={config?.sandbox === true} present={present} signedIn />
      <main id="main" tabIndex={-1} className="frame wide">
        <section className="band pad head">
          <div>
            <p className="eyebrow">RCS text with chips, and SMS fallback</p>
            <h1>Compose once, send as RCS or SMS</h1>
            <p className="lede">One definition becomes the RCS text with its chips and the readable SMS text that goes out when RCS cannot deliver.</p>
          </div>
        </section>

        {(state.error !== null || capabilityFailed) && (
          <div className="band pad">
            <p className="notice" role="status" data-testid="refresh-note">
              <strong>The page could not refresh.</strong>
              <span>It shows the last answer it had and tries again every few seconds.</span>
            </p>
          </div>
        )}

        <div className="console">
          <section className="panel" aria-labelledby="compose-title" data-testid="compose">
            <h2 id="compose-title">Compose</h2>
            <Composer draft={draft} names={names} onChange={setDraft} />
            <Issues issues={issues} />
          </section>

          <div className="col">
            <section className="panel" aria-labelledby="preview-title">
              <h2 id="preview-title">Preview</h2>
              <Preview message={message} values={values} brandName={brandName} />
            </section>
            <SendPanel message={message} hasErrors={hasErrors} names={names} values={values} onValues={setOverrides} templates={data.templates} sandbox={config?.sandbox === true} onChanged={() => void state.reload()} capabilityStamp={capability?.checkedAt ?? ''} />
            <CapabilityPanel capability={capability} busy={capabilityBusy} onRefresh={() => void readCapability(true)} />
          </div>
        </div>

        <div className="activity">
          <Timeline items={data.timeline} onChanged={() => void state.reload()} />
          <ReplyInbox replies={data.replies} />
        </div>

        {config?.demo && !present && (
          <div className="band pad">
            <DevTools
              chips={chips}
              account={capability === null || capability.error ? null : capability.rcs.state === 'missing' ? 'unavailable' : 'capable'}
              onChanged={() => {
                void state.reload();
                void readCapability(true);
              }}
            />
          </div>
        )}

      </main>
      <footer className="foot-note" data-testid="foot-note">
        {config?.standIn && <span>Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.</span>}
        <a href={present ? '/' : '/?view=present'} data-testid="view-link">
          {present ? 'Developer view' : 'Presentation view'}
        </a>
      </footer>
    </div>
  );
}
