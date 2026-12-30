import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, messageOf, type User } from './api.ts';
import { AccountPage } from './AccountPage.tsx';
import { AskPage } from './AskPage.tsx';
import { AuthPage, ResetPage } from './AuthPage.tsx';
import { ComparePage } from './ComparePage.tsx';
import { Home } from './Home.tsx';
import { InsightsPage } from './InsightsPage.tsx';
import { Lamp } from './Lamp.tsx';
import { Library } from './Library.tsx';
import { QuizPage } from './QuizPage.tsx';
import { QuizzesPage } from './QuizzesPage.tsx';
import { SearchPage } from './SearchPage.tsx';
import { SourcePage } from './SourcePage.tsx';
import { SyllabusPage } from './SyllabusPage.tsx';

export function App() {
  // undefined: still checking; null: logged out
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const section = pathname.split('/')[1];

  // Not on every address change: saving a new conversation changes it too, and must not jump to the top.
  useEffect(() => { window.scrollTo(0, 0); }, [section]);

  useEffect(() => {
    api<{ user: User }>('GET', '/auth/me')
      .then((r) => setUser(r.user))
      .catch((err) => (err instanceof ApiError && err.status === 401 ? setUser(null) : setError(messageOf(err))));
  }, []);

  /** Someone in a demo who wants an account goes to the sign-up form. */
  async function logOut(to = '/') {
    try {
      await api('POST', '/auth/logout');
      navigate(to);
      setUser(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const home = pathname === '/';
  const topbar = (
    <header className={`topbar${home ? ' over' : ''}`}>
      <Link to="/" className="brand" aria-label="Knowledge assistant, home"><Mark /><span>Knowledge assistant</span></Link>
      {user && (
        <nav>
          <NavLink to="/library">Library</NavLink>
          <NavLink to="/ask">Ask</NavLink>
          <NavLink to="/compare">Compare</NavLink>
          <NavLink to="/quiz">Quiz</NavLink>
          <NavLink to="/syllabus">Syllabus</NavLink>
          <NavLink to="/insights">Insights</NavLink>
        </nav>
      )}
      {user && <NavLink className="me" to="/account" aria-label="Your account" title="Your account"><Person /><span className="email">{user.email}</span></NavLink>}
      {user && <button className="quiet" onClick={() => logOut()}>{user.demo ? 'Leave demo' : 'Log out'}</button>}
      {user === null && home && <Link className="button quiet" to="/login">Log in</Link>}
      {!home && <Lamp />}
    </header>
  );

  function enter(entered: User) {
    setUser(entered);
    navigate('/library');
  }

  // Also for someone who is still logged in here.
  if (pathname === '/reset') return <>{topbar}<ResetPage onDone={enter} /></>;
  // The home page doesn't need to wait for the server.
  if (home) return <>{topbar}<main className="full"><Home user={error ? null : user} onDemo={enter} /></main></>;
  if (user === undefined) {
    return (
      <>
        {topbar}
        <div className="center">
          <p>{error || 'Loading…'}</p>
          {error && <button onClick={() => location.reload()}>Try again</button>}
        </div>
      </>
    );
  }
  // Someone who opens a link to a file while logged out lands on that file after logging in.
  if (user === null) return <>{topbar}<AuthPage key={pathname} start={pathname === '/signup' ? 'signup' : 'login'} onDone={setUser} /></>;

  return (
    <>
      {topbar}
      {/* A new key for each section replays the entrance. Inside a section nothing is rebuilt. */}
      <main key={section} className="page">
        {user.demo && (
          <p className="demo-note">
            You're trying the demo, with sample files. It's deleted after 24 hours. <button className="link" onClick={() => logOut('/signup')}>Create your own account</button>
          </p>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <Routes>
          <Route path="/library" element={<Library />} />
          <Route path="/ask/:id?" element={<AskPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/quiz" element={<QuizzesPage />} />
          <Route path="/quiz/:id" element={<QuizPage />} />
          <Route path="/syllabus/:id?" element={<SyllabusPage />} />
          <Route path="/insights" element={<InsightsPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/notes/new" element={<SourcePage key="new" />} />
          <Route path="/sources/:id" element={<SourcePage key="existing" />} />
          <Route path="/account" element={<AccountPage user={user} onDeleted={() => { navigate('/'); setUser(null); }} />} />
          <Route path="/login" element={<Navigate to="/library" replace />} />
          <Route path="/signup" element={<Navigate to="/library" replace />} />
          <Route path="*" element={<p>This page doesn't exist. <Link to="/library">Go to your library</Link></p>} />
        </Routes>
      </main>
    </>
  );
}

function Person() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.6-6 8-6s8 2 8 6" />
    </svg>
  );
}

function Mark() {
  return (
    <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M9 10h14M9 16h14M9 22h8" stroke="var(--on-accent)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
