import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, makeQuiz, messageOf, type Category, type QuizMode, type QuizSummary, type Source, type Topic } from './api.ts';

interface Overview {
  quizzes: QuizSummary[];
  due: number;
  topics: Topic[];
  available: boolean;
}

const REVIEW_SIZE = 20;
const TOPIC_SIZE = 10;

/** Make a quiz, review what was missed, and see which topics need work. */
export function QuizzesPage() {
  const navigate = useNavigate();
  const [overview, setOverview] = useState<Overview>();
  const [sources, setSources] = useState<Source[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [mode, setMode] = useState<QuizMode>('choice');
  const [making, setMaking] = useState<{ done: number; total: number }>();
  const [error, setError] = useState('');
  const stop = useRef<AbortController>(undefined);

  useEffect(() => {
    Promise.all([
      api<Overview>('GET', '/quizzes').then(setOverview),
      api<{ sources: Source[] }>('GET', '/sources').then((r) => setSources(r.sources)),
      api<{ categories: Category[] }>('GET', '/categories').then((r) => setCategories(r.categories)),
    ]).catch((err) => setError(messageOf(err)));
    return () => stop.current?.abort();
  }, []);

  // Files that are still being read appear in the list by themselves.
  const reading = sources.some((s) => s.status === 'queued' || s.status === 'processing');
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => {
      api<{ sources: Source[] }>('GET', '/sources').then((r) => setSources(r.sources)).catch(() => {}); // the next check may work
    }, 3000);
    return () => clearInterval(timer);
  }, [reading]);

  async function make(wanted: Omit<Parameters<typeof makeQuiz>[0], 'mode'>) {
    const controller = new AbortController();
    stop.current = controller;
    setError('');
    setMaking({ done: 0, total: wanted.count });
    try {
      const id = await makeQuiz({ ...wanted, mode }, controller.signal, ({ done, total }) => setMaking({ done, total }));
      if (!controller.signal.aborted) navigate(`/quiz/${id}`, { state: wanted.source_ids && { asked: wanted.count } });
    } catch (err) {
      if (!controller.signal.aborted) setError(messageOf(err));
    }
    if (stop.current === controller) setMaking(undefined);
  }

  async function remove(id: string) {
    try {
      await api('DELETE', `/quizzes/${id}`);
      setOverview(await api<Overview>('GET', '/quizzes'));
    } catch (err) {
      setError(messageOf(err));
    }
  }

  if (!overview) return <><h1>Quiz</h1>{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}</>;
  const { quizzes, due, topics, available } = overview;
  return (
    <>
      <div className="heading">
        <h1>Quiz</h1>
        <fieldset className="switch" disabled={Boolean(making)}>
          <legend className="hidden">Kind of quiz</legend>
          {([['choice', 'Multiple choice'], ['cards', 'Flashcards']] as const).map(([value, name]) => (
            <label key={value}><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} /><span>{name}</span></label>
          ))}
        </fieldset>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {due > 0 && (
        <div className="panel row review">
          <p><strong>{due === 1 ? '1 question is' : `${due} questions are`} ready to review.</strong> Ones you missed, and ones you may be forgetting.</p>
          <button className="primary" disabled={Boolean(making)} onClick={() => make({ review: true, count: REVIEW_SIZE })}>Review</button>
        </div>
      )}

      {available
        ? <Maker sources={sources} categories={categories} making={making} timed={mode === 'choice'} onMake={make} onStop={() => { stop.current?.abort(); setMaking(undefined); }} />
        : <p className="empty">New questions need the AI model, which isn't set up on this server yet. The README explains how.</p>}

      {topics.length > 0 && (
        <section>
          <h2>Your topics</h2>
          <p className="muted">Weakest first, counting your newest answer to each question.</p>
          <ul className="plain topics">
            {topics.map((t) => (
              <li key={t.topic}>
                <span>{t.topic}{t.total > 1 && t.correct / t.total < 0.7 && <em>Needs work</em>}{t.total > 1 && t.correct / t.total >= 0.8 && <em className="strong">Strong</em>}</span>
                <span className="muted">{t.correct} of {t.total} right</span>
                <button aria-label={`Practise ${t.topic}`} disabled={Boolean(making)} onClick={() => make({ topic: t.topic, count: TOPIC_SIZE })}>Practise</button>
                <span className="bar" aria-hidden="true"><i style={{ width: `${(t.correct / t.total) * 100}%` }} /></span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {quizzes.length > 0 && (
        <section>
          <h2>Your quizzes</h2>
          <ul className="plain quizzes">
            {quizzes.map((q) => <Row key={q.id} quiz={q} onRemove={() => remove(q.id)} />)}
          </ul>
        </section>
      )}
    </>
  );
}

function Row({ quiz: q, onRemove }: { quiz: QuizSummary; onRemove: () => void }) {
  const [asking, setAsking] = useState(false);
  const when = new Date(q.created_at).toLocaleDateString('en', { month: 'short', day: 'numeric' });
  const state = q.answered < q.total && !q.finished ? `${q.answered} of ${q.total} answered` : `${q.correct} of ${q.total} ${q.mode === 'cards' ? 'known' : 'right'}`;
  return (
    <li>
      <Link to={`/quiz/${q.id}`}>{q.title}</Link>
      <span className="muted">{q.mode === 'cards' ? 'Flashcards' : q.seconds ? `Timed quiz, ${q.seconds / 60} min` : 'Quiz'} · {when} · {state}</span>
      {asking ? (
        <span className="ask-delete">
          <button className="danger" onClick={onRemove}>Delete</button>
          <button autoFocus onClick={() => setAsking(false)}>Keep</button>
        </span>
      ) : <button className="quiet" aria-label={`Delete ${q.title}`} onClick={() => setAsking(true)}>Delete</button>}
    </li>
  );
}

const SIZES = [5, 10, 15, 20, 30, 50];
const MAX_SIZE = 50;

function Maker({ sources: all, categories, making, timed, onMake, onStop }: {
  /** Flashcards have no time limit. */
  timed: boolean;
  sources: Source[];
  categories: Category[];
  making?: { done: number; total: number };
  onMake: (wanted: { source_ids: string[]; count: number; minutes?: number; first_page?: number; last_page?: number }) => void;
  onStop: () => void;
}) {
  const [params] = useSearchParams();
  const [about, setAbout] = useState(params.get('source') ?? 'all');
  const [count, setCount] = useState('10');
  const [other, setOther] = useState(false);
  const [minutes, setMinutes] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const sources = all.filter((s) => s.status === 'ready');
  const file = sources.find((s) => s.id === about);
  const filled = categories.filter((c) => sources.some((s) => s.category_id === c.id));
  const missing = <NotReady sources={all.filter((s) => s.status !== 'ready')} />;
  if (all.length === 0) return <p className="empty">Add a note, PDF, Word file or picture first. <Link to="/library">Go to your library</Link></p>;
  if (sources.length === 0) return missing;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const chosen = file ? [file] : about === 'all' ? sources : sources.filter((s) => s.category_id === about);
    const pages = file?.type === 'pdf' ? { first_page: Number(first) || undefined, last_page: Number(last) || undefined } : {};
    onMake({ source_ids: chosen.map((s) => s.id), count: Number(count), minutes: (timed && Number(minutes)) || undefined, ...pages });
  }

  return (
    <>
    <form className="panel maker" onSubmit={submit}>
      <label className="about">
        What should it be about?
        <select value={file || about === 'all' || filled.some((c) => c.id === about) ? about : 'all'} onChange={(e) => setAbout(e.target.value)} disabled={Boolean(making)}>
          <option value="all">Everything in my library</option>
          {filled.length > 0 && <optgroup label="Categories">{filled.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>}
          <optgroup label="Files">{sources.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</optgroup>
        </select>
      </label>
      {file?.type === 'pdf' && (
        <>
          <label>From page<input type="number" min={1} placeholder="First" value={first} onChange={(e) => setFirst(e.target.value)} disabled={Boolean(making)} /></label>
          <label>To page<input type="number" min={Number(first) || 1} placeholder="Last" value={last} onChange={(e) => setLast(e.target.value)} disabled={Boolean(making)} /></label>
        </>
      )}
      <label>
        Questions
        {other
          ? <input type="number" min={1} max={MAX_SIZE} required autoFocus placeholder={`1 to ${MAX_SIZE}`} value={count} onChange={(e) => setCount(e.target.value)} disabled={Boolean(making)} />
          : (
            <select value={count} disabled={Boolean(making)} onChange={(e) => { if (e.target.value === 'other') { setOther(true); setCount(''); } else setCount(e.target.value); }}>
              {SIZES.map((n) => <option key={n}>{n}</option>)}
              <option value="other">Other…</option>
            </select>
          )}
      </label>
      {timed && <label>Minutes<input type="number" min={1} max={300} placeholder="No limit" value={minutes} onChange={(e) => setMinutes(e.target.value)} disabled={Boolean(making)} /></label>}
      {making ? (
        <div className="making">
          <progress aria-label="Questions ready" max={making.total} value={making.done} />
          <span role="status">{making.done} of {making.total} ready. Each question is checked before you see it.</span>
          <button type="button" onClick={onStop}>Stop</button>
        </div>
      ) : <button className="primary">Make it</button>}
    </form>
    {missing}
    </>
  );
}

/** Says which files can't be chosen, and why. Otherwise they would just seem to be ignored. */
function NotReady({ sources }: { sources: Source[] }) {
  if (sources.length === 0) return null;
  const failed = sources.filter((s) => s.status === 'failed');
  const names = (files: Source[]) => files.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link to={`/sources/${s.id}`}>{s.title}</Link></span>);
  return (
    <div className="muted not-ready" role="status">
      {failed.length < sources.length && <p>Still being read, and added to the list when ready: {names(sources.filter((s) => s.status !== 'failed'))}</p>}
      {failed.length > 0 && <p>Left out, because no text could be read: {names(failed)}</p>}
    </div>
  );
}
