import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, makeQuiz, messageOf } from './api.ts';

interface Place { source_id: string; title: string; page: number | null }
interface Quoted extends Place { quote: string }
interface Insights {
  week: { answered: number; correct: number; answered_before: number; correct_before: number; asked: number; due: number };
  weak: { topic: string; total: number; correct: number; pages: Place[]; also: Place[] }[];
  /** Missed questions about something two sources disagree on. */
  clashes: { id: string; question: string; a: Quoted; b: Quoted }[];
  returning: (Place & { times: number; questions: string[]; quizzed: boolean })[];
  gaps: { id: string; conversation_id: string; question: string }[];
  syllabuses: { id: string; title: string; total: number; gaps: number; names: string[] }[];
  untouched: { id: string; title: string; last_opened_at: string | null }[];
}

const PRACTICE = 10;
const percent = (part: number, all: number) => `${Math.round((part / all) * 100)}%`;

/** What to study next, worked out from quizzes, questions, comparisons and syllabuses. */
export function InsightsPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<Insights>();
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const stop = useRef<AbortController>(undefined);

  useEffect(() => {
    api<Insights>('GET', '/insights').then(setData).catch((err) => setError(messageOf(err)));
    return () => stop.current?.abort();
  }, []);

  async function practise(what: { topic: string } | { review: true }) {
    const controller = new AbortController();
    stop.current = controller;
    setError('');
    setStarting(true);
    try {
      const id = await makeQuiz({ mode: 'choice', count: PRACTICE, ...what }, controller.signal, () => {});
      if (!controller.signal.aborted) navigate(`/quiz/${id}`);
    } catch (err) {
      if (!controller.signal.aborted) setError(messageOf(err));
    }
    setStarting(false);
  }

  async function dismiss(id: string) {
    setError('');
    try {
      await api('POST', `/insights/gaps/${id}/dismiss`);
      setData((d) => d && { ...d, gaps: d.gaps.filter((g) => g.id !== id) });
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const heading = <div className="heading"><h1>Insights</h1></div>;
  const problem = error && <p className="error" role="alert">{error}</p>;
  if (!data) return <>{heading}{problem || <p>Loading…</p>}</>;
  const { week, weak, clashes, returning, gaps, syllabuses, untouched } = data;
  const active = week.answered + week.answered_before + week.asked + week.due > 0;
  const something = [weak, clashes, returning, gaps, syllabuses, untouched].some((list) => list.length > 0);
  return (
    <div className="insights">
      {heading}
      {problem}
      {active && <Week week={week} busy={starting} onReview={() => practise({ review: true })} />}
      {!something && (
        <p className="empty">
          {active ? 'Nothing needs your attention right now.' : 'Nothing to show yet.'}{' '}
          This page fills up as you <Link to="/quiz">take quizzes</Link>, <Link to="/ask">ask questions</Link> and <Link to="/syllabus">check your syllabus</Link>.
        </p>
      )}
      <div className="insight-grid">
        {clashes.length > 0 && (
          <Card wide title="You got these wrong, and your sources disagree" why="Find out which one is right before you learn it.">
            <ul className="plain">
              {clashes.map((c) => (
                <li key={c.id}>
                  <strong>{c.question}</strong>
                  <div className="sides">{[c.a, c.b].map((side, i) => <figure key={i}><blockquote>{side.quote}</blockquote><figcaption><To place={side} /></figcaption></figure>)}</div>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {weak.length > 0 && (
          <Card title="Study these first" why="Your weakest quiz topics, and the pages to read again.">
            <ul className="plain">
              {weak.map((t) => (
                <li key={t.topic}>
                  <div className="line"><strong>{t.topic}</strong><span className="muted">{t.correct} of {t.total} right</span></div>
                  <Bar part={t.correct} all={t.total} />
                  <p>Read again: <Places list={t.pages} /></p>
                  {t.also.length > 0 && <p>Also explained in: <Places list={t.also} /></p>}
                  <button disabled={starting} aria-label={`Practise ${t.topic}`} onClick={() => practise({ topic: t.topic })}>Practise</button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {syllabuses.length > 0 && (
          <Card title="Missing from your notes" why="Topics in your syllabus that none of your files explain.">
            <ul className="plain">
              {syllabuses.map((s) => (
                <li key={s.id}>
                  <div className="line"><Link to={`/syllabus/${s.id}`}>{s.title}</Link><span className="muted">{s.gaps} of {s.total} topics</span></div>
                  <p>{s.names.join(', ')}{s.gaps > s.names.length && ` and ${s.gaps - s.names.length} more`}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {returning.length > 0 && (
          <Card title="You keep coming back to" why="Pages that answered three or more of your questions this month.">
            <ul className="plain">
              {returning.map((r) => (
                <li key={`${r.source_id} ${r.page}`}>
                  <div className="line"><To place={r} /><span className="muted">{r.times} questions</span></div>
                  <p className="muted">{r.questions.map((q) => `“${q}”`).join(' ')}</p>
                  {!r.quizzed && <p>You haven't quizzed yourself on this yet. <Link to={`/quiz?source=${r.source_id}`}>Make a quiz</Link></p>}
                </li>
              ))}
            </ul>
          </Card>
        )}
        {gaps.length > 0 && (
          <Card title="Your library had no answer" why="Add a note or PDF about these, or dismiss them.">
            <ul className="plain">
              {gaps.map((g) => (
                <li key={g.id} className="line">
                  <Link to={`/ask/${g.conversation_id}`}>{g.question}</Link>
                  <button className="quiet" aria-label={`Dismiss: ${g.question}`} title="Dismiss" onClick={() => dismiss(g.id)}>×</button>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {untouched.length > 0 && (
          <Card title="Not touched in a while" why="You haven't opened, asked about or been quizzed on these for two weeks.">
            <ul className="plain">
              {untouched.map((s) => (
                <li key={s.id} className="line">
                  <Link to={`/sources/${s.id}`}>{s.title}</Link>
                  <span className="muted">{s.last_opened_at ? new Date(s.last_opened_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'Never opened'}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </div>
  );
}

function Week({ week: w, busy, onReview }: { week: Insights['week']; busy: boolean; onReview: () => void }) {
  return (
    <section className="week" aria-label="Your week">
      <div>
        <strong>{w.answered}</strong>
        <span>quiz {w.answered === 1 ? 'question' : 'questions'} answered this week</span>
        <small>{w.answered_before} the week before</small>
      </div>
      <div>
        <strong>{w.answered > 0 ? percent(w.correct, w.answered) : '–'}</strong>
        <span>of them right</span>
        <small>{w.answered_before > 0 ? `${percent(w.correct_before, w.answered_before)} the week before` : 'Nothing to compare with yet'}</small>
      </div>
      <div>
        <strong>{w.asked}</strong>
        <span>{w.asked === 1 ? 'question' : 'questions'} asked this week</span>
      </div>
      <div>
        <strong>{w.due}</strong>
        <span>ready to review</span>
        {w.due > 0 && <button className="primary" disabled={busy} onClick={onReview}>Review</button>}
      </div>
    </section>
  );
}

function Card({ title, why, wide, children }: { title: string; why: string; wide?: boolean; children: ReactNode }) {
  return <section className={`insight${wide ? ' wide' : ''}`}><h2>{title}</h2><p className="muted">{why}</p>{children}</section>;
}

const Bar = ({ part, all }: { part: number; all: number }) => <span className="share" aria-hidden="true"><i style={{ width: percent(part, all) }} /></span>;

const To = ({ place: p }: { place: Place }) => <Link to={`/sources/${p.source_id}${p.page ? `?page=${p.page}` : ''}`}>{p.title}{p.page ? `, page ${p.page}` : ''}</Link>;

const Places = ({ list }: { list: Place[] }) => list.map((p, i) => <span key={i}>{i > 0 && ', '}<To place={p} /></span>);
