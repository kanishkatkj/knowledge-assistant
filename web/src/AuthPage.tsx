import { useState, type SubmitEvent } from 'react';
import { api, messageOf, type User } from './api.ts';
import { Desk } from './Desk.tsx';

type Mode = 'login' | 'signup';

export function AuthPage({ start, onDone }: { start: Mode; onDone: (user: User) => void }) {
  const [mode, setMode] = useState(start);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(false);
  const isLogin = mode === 'login';

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const { user } = await api<{ user: User }>('POST', `/auth/${mode}`, Object.fromEntries(form));
      onDone(user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <Desk />
      <div className="card">
        <h1>{isLogin ? 'Welcome back' : 'Create your account'}</h1>
        <p className="muted">{isLogin ? 'Log in to open your library.' : 'Then add your first notes and files.'}</p>
        <form onSubmit={submit}>
          <label>
            Email
            <input name="email" type="email" autoComplete="email" required />
          </label>
          <div className="field">
            <label htmlFor="password">Password</label>
            <div className="password">
              <input
                id="password"
                name="password"
                type={visible ? 'text' : 'password'}
                autoComplete={isLogin ? 'current-password' : 'new-password'}
                autoCapitalize="none"
                spellCheck={false}
                minLength={8}
                required
              />
              <button
                type="button"
                aria-label={visible ? 'Hide password' : 'Show password'}
                title={visible ? 'Hide password' : 'Show password'}
                onMouseDown={(e) => e.preventDefault()} // keep the cursor in the field
                onClick={() => setVisible(!visible)}
              >
                <EyeIcon crossed={visible} />
              </button>
            </div>
            {!isLogin && <small>At least 8 characters</small>}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>{isLogin ? 'Log in' : 'Create account'}</button>
        </form>
        <p className="muted">
          {isLogin ? 'New here?' : 'Already have an account?'}{' '}
          <button className="link" onClick={() => { setMode(isLogin ? 'signup' : 'login'); setError(''); setVisible(false); }}>
            {isLogin ? 'Create an account' : 'Log in'}
          </button>
        </p>
      </div>
    </main>
  );
}

function EyeIcon({ crossed }: { crossed: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
      {crossed && <path d="M4 4l16 16" />}
    </svg>
  );
}
