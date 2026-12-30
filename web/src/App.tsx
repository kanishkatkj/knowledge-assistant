import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, ApiError, messageOf, type User } from './api.ts';
import { AskPage } from './AskPage.tsx';
import { AuthPage } from './AuthPage.tsx';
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

  async function logOut() {
    try {
      await api('POST', '/auth/logout');
      navigate('/');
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
      {user && <span className="email">{user.email}</span>}
      {user && <button className="quiet" onClick={logOut}>Log out</button>}
      {user === null && home && <Link className="button quiet" to="/login">Log in</Link>}
      {!home && <Lamp />}
    </header>
  );

  // The home page doesn't need to wait for the server.
  if (home) return <>{topbar}<main className="full"><Home user={error ? null : user} /></main></>;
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
          <Route path="/login" element={<Navigate to="/library" replace />} />
          <Route path="/signup" element={<Navigate to="/library" replace />} />
          <Route path="*" element={<p>This page doesn't exist. <Link to="/library">Go to your library</Link></p>} />
        </Routes>
      </main>
    </>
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
