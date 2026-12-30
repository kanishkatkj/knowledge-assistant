import { useEffect, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, messageOf, type SearchResult } from './api.ts';

export function SearchBox({ initial = '' }: { initial?: string }) {
  const navigate = useNavigate();
  const [text, setText] = useState(initial);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (text.trim()) navigate(`/search?q=${encodeURIComponent(text.trim())}`);
  }

  return (
    <form className="search" role="search" onSubmit={submit}>
      <input
        type="search"
        aria-label="Search your notes and files"
        placeholder="Search in your own words"
        maxLength={500}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button>Search</button>
    </form>
  );
}

export function SearchPage() {
  const query = useSearchParams()[0].get('q') ?? '';
  const [results, setResults] = useState<SearchResult[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!query) return;
    let current = true; // ignore a slow reply to an earlier search
    setResults(undefined);
    setError('');
    api<{ results: SearchResult[] }>('POST', '/search', { query })
      .then((r) => current && setResults(r.results))
      .catch((err) => current && setError(messageOf(err)));
    return () => { current = false; };
  }, [query]);

  return (
    <>
      <Link to="/library">Back to library</Link>
      <div className="heading"><h1>Search</h1></div>
      <SearchBox key={query} initial={query} />
      {error && <p className="error" role="alert">{error}</p>}
      {query && !results && !error && <p role="status">Searching…</p>}
      {results?.length === 0 && (
        <p className="empty">Nothing to search yet. New notes and files take a moment to get ready.</p>
      )}
      {results && results.length > 0 && <p className="muted">Closest matches first</p>}
      <ul className="sources results">
        {results?.map((r) => (
          <li key={`${r.source_id}-${r.page}`}>
            <Link to={`/sources/${r.source_id}${r.page ? `?page=${r.page}` : ''}`}>
              <span className={`kind ${r.type}`}>{r.type === 'pdf' ? 'PDF' : 'Note'}</span>
              <span className="title">{r.title}</span>
              <span className="preview"><Extract text={r.extract} /></span>
              <span className="meta">{r.page && `Page ${r.page}`}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Shows the matching words highlighted. */
function Extract({ text }: { text: string }) {
  // Splitting on both markers makes every second part a match.
  return text.split(/[\u0002\u0003]/).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}
