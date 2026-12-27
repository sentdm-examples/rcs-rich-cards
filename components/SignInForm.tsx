'use client';

import { type FormEvent, useState } from 'react';
import { api } from '@/lib/client/api';
import { useTask } from '@/lib/client/hooks';
import { ErrorNote } from './Feedback';
import { TextField } from './Field';

export function SignInForm({ expired }: { expired: boolean }) {
  const [passphrase, setPassphrase] = useState('');
  const task = useTask();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await task.run(() => api('/api/session/login', { method: 'POST', body: { passphrase } }));
    if (result.ok) window.location.href = '/';
  }

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      {expired && (
        <p className="notice" role="status">
          Your session ended. Sign in again.
        </p>
      )}
      <TextField label="Passphrase" type="password" autoComplete="current-password" value={passphrase} onChange={setPassphrase} testId="passphrase" />
      <ErrorNote error={task.error} />
      <div className="form-foot">
        <button type="submit" className="btn btn-primary" disabled={task.pending || passphrase === ''}>
          Sign in
        </button>
      </div>
    </form>
  );
}
