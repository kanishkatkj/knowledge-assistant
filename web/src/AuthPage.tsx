import { useState, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, type User } from './api.ts';
import { DemoButton } from './DemoButton.tsx';
import { Desk } from './Desk.tsx';
import { PasswordField } from './PasswordField.tsx';

type Mode = 'login' | 'signup' | 'forgot';

const TEXTS = {
  login: { title: 'Welcome back', about: 'Log in to open your library.', button: 'Log in' },
  signup: { title: 'Create your account', about: 'Then add your first notes and files.', button: 'Create account' },
  forgot: { title: 'Forgot your password?', about: "Enter your email, and we'll send you a link to choose a new one.", button: 'Send the link' },
};

export function AuthPage({ start, onDone }: { start: Mode; onDone: (user: User) => void }) {
  const [mode, setMode] = useState(start);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState('');
  const { title, about, button } = TEXTS[mode];

  function go(next: Mode) {
    setMode(next);
    setError('');
    setSentTo('');
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      if (mode === 'forgot') {
        await api('POST', '/auth/forgot', form);
        setSentTo(String(form.email));
      } else {
        const { user } = await api<{ user: User }>('POST', `/auth/${mode}`, form);
        return onDone(user);
      }
    } catch (err) {
      setError(messageOf(err));
    }
    setBusy(false);
  }

  return (
    <main className="auth">
      <Desk />
      <div className="card">
        <h1>{title}</h1>
        {sentTo ? (
          <p role="status">If {sentTo} has an account, an email is on its way. The link in it works for an hour. Check your spam folder too.</p>
        ) : (
          <>
            <p className="muted">{about}</p>
            <form onSubmit={submit}>
              <label>
                Email
                <input name="email" type="email" autoComplete="email" required />
              </label>
              {mode !== 'forgot' && <PasswordField key={mode} isNew={mode === 'signup'} />}
              {error && <p className="error" role="alert">{error}</p>}
              <button className="primary" disabled={busy}>{button}</button>
            </form>
          </>
        )}
        {mode === 'login' && <p><button className="link" onClick={() => go('forgot')}>Forgot your password?</button></p>}
        <p className="muted">
          {mode === 'login' ? 'New here?' : mode === 'signup' ? 'Already have an account?' : 'Remembered it?'}{' '}
          <button className="link" onClick={() => go(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Create an account' : 'Log in'}</button>
        </p>
        {mode !== 'forgot' && <DemoButton onDone={onDone} />}
      </div>
    </main>
  );
}

/** Opened from the link in the email. The part after # is the proof that it was sent. */
export function ResetPage({ onDone }: { onDone: (user: User) => void }) {
  const [token] = useState(() => location.hash.slice(1));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const { password } = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      onDone((await api<{ user: User }>('POST', '/auth/reset', { token, password })).user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <Desk />
      <div className="card">
        <h1>Choose a new password</h1>
        <p className="muted">You'll be logged out on your other devices.</p>
        <form onSubmit={submit}>
          <PasswordField label="New password" isNew />
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary" disabled={busy}>Save and log in</button>
        </form>
        <p><Link to="/login">Back to log in</Link></p>
      </div>
    </main>
  );
}
