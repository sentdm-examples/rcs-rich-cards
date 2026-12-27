'use client';

import { api } from '@/lib/client/api';

interface Props {
  brandName: string;
  sandbox: boolean;
  present: boolean;
  signedIn: boolean;
}

export function Topbar({ brandName, sandbox, present, signedIn }: Props) {
  async function signOut() {
    await api('/api/session/logout', { method: 'POST' }).catch(() => undefined);
    window.location.href = '/sign-in';
  }
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="5" width="17" height="11" rx="3" />
              <path d="M8 20l3-4" />
            </svg>
          </span>
          <a href="/" className="name">
            {brandName}
          </a>
          {sandbox && !present && (
            <span className="mode sandbox" role="status">
              Sandbox mode
            </span>
          )}
        </div>
        {signedIn && (
          <div className="top-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
