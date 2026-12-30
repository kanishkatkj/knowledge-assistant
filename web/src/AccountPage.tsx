import { useEffect, useState, type SubmitEvent } from 'react';
import { api, messageOf, type User } from './api.ts';

const inMb = (bytes: number) => (bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0);

/** How much space is used, and deleting the account. */
export function AccountPage({ user, onDeleted }: { user: User; onDeleted: () => void }) {
  const [space, setSpace] = useState<{ used: number; limit: number | null }>();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { api<NonNullable<typeof space>>('GET', '/auth/account').then(setSpace).catch((err) => setError(messageOf(err))); }, []);

  async function remove(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('POST', '/auth/delete-account', Object.fromEntries(new FormData(event.currentTarget)));
      onDeleted();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <>
      <div className="heading"><h1>Your account</h1></div>
      <section className="panel account">
        <h2>{user.demo ? 'Demo' : user.email}</h2>
        {user.demo && <p>This demo and everything in it is deleted after 24 hours, or when you leave it.</p>}
        {space && (
          <>
            <p>{space.limit === null ? `Your files and notes take up ${inMb(space.used)} MB.` : `Your files and notes use ${inMb(space.used)} of ${inMb(space.limit)} MB.`}</p>
            {space.limit !== null && <progress aria-label="Space used" max={space.limit} value={space.used} />}
          </>
        )}
      </section>
      {!user.demo && (
        <section className="panel account">
          <h2>Delete my account</h2>
          <p>This removes your files, notes, sticky notes, conversations and quizzes for good. It can't be undone.</p>
          {asking ? (
            <form onSubmit={remove}>
              <label>Your password, to be sure it's you<input name="password" type="password" autoComplete="current-password" required autoFocus /></label>
              <div className="tools">
                <button className="danger" disabled={busy}>{busy ? 'Deleting…' : 'Delete everything'}</button>
                <button type="button" disabled={busy} onClick={() => { setAsking(false); setError(''); }}>Keep my account</button>
              </div>
            </form>
          ) : <button className="danger" onClick={() => setAsking(true)}>Delete my account…</button>}
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}
