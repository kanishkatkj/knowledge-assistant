import { useEffect, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, messageOf, type FoundSticky, type SearchResult } from './api.ts';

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
  const [stickies, setStickies] = useState<FoundSticky[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!query) return;
    let current = true; // ignore a slow reply to an earlier search
    setResults(undefined);
    setStickies([]);
    setError('');
    api<{ results: SearchResult[]; stickies: FoundSticky[] }>('POST', '/search', { query })
      .then((r) => { if (current) { setResults(r.results); setStickies(r.stickies); } })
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
      {stickies.length > 0 && (
        <section className="found-stickies">
          <h2>On your sticky notes</h2>
          <ul className="plain">
            {stickies.map((s) => (
              <li key={s.id}>
                <Link className={s.color} to={`/sources/${s.source_id}?page=${s.page}`}><span>{s.body}</span><small>{s.title}, page {s.page}</small></Link>
              </li>
            ))}
          </ul>
          <h2>In your files</h2>
        </section>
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
