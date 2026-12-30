import { useEffect, useState } from 'react';
import { api, messageOf, type User } from './api.ts';

/** Opens a library with sample files. Shows nothing on sites without a demo. */
export function DemoButton({ onDone }: { onDone: (user: User) => void }) {
  const [offered, setOffered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { api<{ demo: boolean }>('GET', '/auth/options').then((r) => setOffered(r.demo)).catch(() => {}); }, []);

  async function start() {
    setBusy(true);
    setError('');
    try {
      onDone((await api<{ user: User }>('POST', '/auth/demo')).user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  if (!offered) return null;
  return (
    <>
      <button className="try-demo" disabled={busy} onClick={start}>{busy ? 'Opening the demo…' : 'Try it without an account'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
