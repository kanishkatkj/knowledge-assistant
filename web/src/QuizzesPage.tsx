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
      api<{ sources: Source[] }>('GET', '/sources').then((r) => setSources(r.sources.filter((s) => s.status === 'ready'))),
      api<{ categories: Category[] }>('GET', '/categories').then((r) => setCategories(r.categories)),
    ]).catch((err) => setError(messageOf(err)));
    return () => stop.current?.abort();
  }, []);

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
        ? <Maker sources={sources} categories={categories} making={making} onMake={make} onStop={() => { stop.current?.abort(); setMaking(undefined); }} />
        : <p className="empty">New questions need the AI model, which isn't set up on this server yet. The README explains how.</p>}

      {topics.length > 0 && (
        <section>
          <h2>Your topics</h2>
          <p className="muted">Weakest first, counting your newest answer to each question.</p>
          <ul className="plain topics">
            {topics.map((t) => (
              <li key={t.topic}>
                <span>{t.topic}{t.total > 1 && t.correct / t.total < 0.7 && <em>Needs work</em>}</span>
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
  const state = q.answered < q.total ? `${q.answered} of ${q.total} answered` : `${q.correct} of ${q.total} ${q.mode === 'cards' ? 'known' : 'right'}`;
  return (
    <li>
      <Link to={`/quiz/${q.id}`}>{q.title}</Link>
      <span className="muted">{q.mode === 'cards' ? 'Flashcards' : 'Quiz'} · {when} · {state}</span>
      {asking ? (
        <span className="ask-delete">
          <button className="danger" onClick={onRemove}>Delete</button>
          <button autoFocus onClick={() => setAsking(false)}>Keep</button>
        </span>
      ) : <button className="quiet" aria-label={`Delete ${q.title}`} onClick={() => setAsking(true)}>Delete</button>}
    </li>
  );
}

function Maker({ sources, categories, making, onMake, onStop }: {
  sources: Source[];
  categories: Category[];
  making?: { done: number; total: number };
  onMake: (wanted: { source_ids: string[]; count: number; first_page?: number; last_page?: number }) => void;
  onStop: () => void;
}) {
  const [params] = useSearchParams();
  const [about, setAbout] = useState(params.get('source') ?? 'all');
  const [count, setCount] = useState(10);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const file = sources.find((s) => s.id === about);
  const filled = categories.filter((c) => sources.some((s) => s.category_id === c.id));
  if (sources.length === 0) return <p className="empty">Add a note or a PDF first. <Link to="/library">Go to your library</Link></p>;

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const chosen = file ? [file] : about === 'all' ? sources : sources.filter((s) => s.category_id === about);
    const pages = file?.type === 'pdf' ? { first_page: Number(first) || undefined, last_page: Number(last) || undefined } : {};
    onMake({ source_ids: chosen.map((s) => s.id), count, ...pages });
  }

  return (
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
      <label>Questions<select value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={Boolean(making)}>{[5, 10, 20].map((n) => <option key={n}>{n}</option>)}</select></label>
      {making ? (
        <div className="making">
          <progress aria-label="Questions ready" max={making.total} value={making.done} />
          <span role="status">{making.done} of {making.total} ready. Each question is checked before you see it.</span>
          <button type="button" onClick={onStop}>Stop</button>
        </div>
      ) : <button className="primary">Make it</button>}
    </form>
  );
}
