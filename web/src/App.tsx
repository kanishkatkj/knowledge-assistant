import { useEffect, useState } from 'react';
import { Link, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { api, ApiError, messageOf, type User } from './api.ts';
import { AskPage } from './AskPage.tsx';
import { AuthPage } from './AuthPage.tsx';
import { ComparePage } from './ComparePage.tsx';
import { Library } from './Library.tsx';
import { SearchPage } from './SearchPage.tsx';
import { SourcePage } from './SourcePage.tsx';

export function App() {
  // undefined: still checking; null: logged out
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api<{ user: User }>('GET', '/auth/me')
      .then((r) => setUser(r.user))
      .catch((err) => (err instanceof ApiError && err.status === 401 ? setUser(null) : setError(messageOf(err))));
  }, []);

  async function logOut() {
    try {
      await api('POST', '/auth/logout');
      setUser(null);
      navigate('/');
    } catch (err) {
      setError(messageOf(err));
    }
  }

  if (user === undefined) {
    return (
      <div className="center">
        <p>{error || 'Loading…'}</p>
        {error && <button onClick={() => location.reload()}>Try again</button>}
      </div>
    );
  }
  if (user === null) return <AuthPage onDone={setUser} />;

  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand">Knowledge assistant</Link>
        <nav>
          <NavLink to="/" end>Library</NavLink>
          <NavLink to="/ask">Ask</NavLink>
          <NavLink to="/compare">Compare</NavLink>
        </nav>
        <span className="email">{user.email}</span>
        <button className="quiet" onClick={logOut}>Log out</button>
      </header>
      <main>
        {error && <p className="error" role="alert">{error}</p>}
        <Routes>
          <Route path="/" element={<Library />} />
          <Route path="/ask/:id?" element={<AskPage />} />
          <Route path="/compare" element={<ComparePage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/notes/new" element={<SourcePage key="new" />} />
          <Route path="/sources/:id" element={<SourcePage key="existing" />} />
          <Route path="*" element={<p>This page doesn't exist. <Link to="/">Go to your library</Link></p>} />
        </Routes>
      </main>
    </>
  );
}
