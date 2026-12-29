import { lazy, Suspense, useEffect, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, messageOf, type Source } from './api.ts';

// The PDF viewer is big, so it is only loaded when a PDF is opened.
const PdfReader = lazy(() => import('./PdfReader.tsx'));

/** Shows one PDF or note. Without an id in the address, it is a new note. */
export function SourcePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [source, setSource] = useState<Source>();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    let current = true; // ignore a reply that arrives after moving to another source
    setSource(undefined);
    setError('');
    api<{ source: Source }>('GET', `/sources/${id}`)
      .then((r) => current && setSource(r.source))
      .catch((err) => current && setError(messageOf(err)));
    return () => { current = false; };
  }, [id]);

  async function remove() {
    try {
      await api('DELETE', `/sources/${id}`);
      navigate('/library');
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function retry() {
    try {
      await api('POST', `/sources/${id}/retry`);
      navigate('/library');
    } catch (err) {
      setError(messageOf(err));
    }
  }

  if (id && !source) {
    return <>{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}<Link to="/library">Back to library</Link></>;
  }
  return (
    <>
      {source?.type === 'pdf' ? <Pdf source={source} /> : <Note key={id} source={source} />}
      {error && <p className="error" role="alert">{error}</p>}
      {source?.status === 'failed' && (
        <p>
          <span className="error">Not searchable. {source.problem}</span>{' '}
          <button className="link" onClick={retry}>Try again</button>
        </p>
      )}
      {source && <DeleteButton onDelete={remove} />}
    </>
  );
}

function Pdf({ source }: { source: Source }) {
  const [params] = useSearchParams();
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  return (
    <>
      <Link to="/library">Back to library</Link>
      <div className="heading">
        <h1>{source.title}</h1>
        {source.status === 'ready' && <Link className="button" to={`/quiz?source=${source.id}`}>Quiz me</Link>}
        <a className="button" href={`/api/sources/${source.id}/file#page=${page}`} target="_blank" rel="noreferrer">Open in new tab</a>
      </div>
      <Suspense fallback={<p>Loading…</p>}>
        <PdfReader key={`${source.id} ${page}`} sourceId={source.id} startPage={page} />
      </Suspense>
    </>
  );
}

function Note({ source }: { source?: Source }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState({ title: source?.title ?? '', body: source?.body ?? '' });
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const changed = draft.title !== saved.title || draft.body !== saved.body;

  // The browser asks before closing or reloading with unsaved text.
  useEffect(() => {
    if (!changed) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);

  async function save(event: SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (source) {
        await api('PUT', `/sources/${source.id}`, draft);
        setSaved(draft);
        setLeaving(false);
      } else {
        const made = await api<{ source: Source }>('POST', '/sources/notes', draft);
        navigate(`/sources/${made.source.id}`, { replace: true });
      }
    } catch (err) {
      setError(messageOf(err));
    }
    setBusy(false);
  }

  return (
    <form className="note-editor" onSubmit={save}>
      <div className="heading">
        <Link to="/library" onClick={(e) => { if (changed) { e.preventDefault(); setLeaving(true); } }}>Back to library</Link>
        <span className="muted" role="status">{changed ? 'Not saved' : source ? 'Saved' : ''}</span>
        {source?.status === 'ready' && !changed && /syllab|curricul/i.test(source.title) && <Link className="button" to="/syllabus">Check my notes against it</Link>}
        {source?.status === 'ready' && !changed && <Link className="button" to={`/quiz?source=${source.id}`}>Quiz me</Link>}
        <button className="primary" disabled={busy || !changed}>Save</button>
      </div>
      {leaving && changed && (
        <p className="error" role="alert">
          This note has changes you haven't saved.{' '}
          <Link to="/library">Leave without saving</Link>
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <input
        className="note-title"
        aria-label="Title"
        placeholder="Title"
        maxLength={200}
        required
        autoFocus={!source}
        value={draft.title}
        onChange={(e) => setDraft({ ...draft, title: e.target.value })}
      />
      <textarea
        aria-label="Note"
        placeholder="Write your note"
        value={draft.body}
        onChange={(e) => setDraft({ ...draft, body: e.target.value })}
      />
    </form>
  );
}

function DeleteButton({ onDelete }: { onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button className="quiet danger" onClick={() => setAsking(true)}>Delete</button>;
  return (
    <div className="confirm" role="alert">
      <span>Delete this permanently?</span>
      <button className="danger" onClick={onDelete}>Delete</button>
      <button className="quiet" autoFocus onClick={() => setAsking(false)}>Keep</button>
    </div>
  );
}
