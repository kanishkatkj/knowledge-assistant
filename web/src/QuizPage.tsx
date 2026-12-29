import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api, messageOf, type QuizItem, type QuizMode } from './api.ts';

interface Loaded {
  quiz: { id: string; title: string; mode: QuizMode };
  items: QuizItem[];
}

const isDone = (i: QuizItem) => i.correct !== undefined && i.correct !== null;

/** Takes one quiz or deck of flashcards. Every answer is saved at once, so it can be continued later. */
export function QuizPage() {
  const { id } = useParams();
  const asked: number = useLocation().state?.asked ?? 0;
  const [data, setData] = useState<Loaded>();
  const [at, setAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Loaded>('GET', `/quizzes/${id}`)
      .then((r) => {
        setData(r);
        const next = r.items.findIndex((i) => !isDone(i));
        setAt(next < 0 ? r.items.length : next);
      })
      .catch((err) => setError(messageOf(err)));
  }, [id]);

  if (!data) return <>{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}<Link to="/quiz">Back to quizzes</Link></>;
  const { quiz, items } = data;
  const item = items[at];
  const cards = quiz.mode === 'cards';

  async function answer(body: { picked: number } | { knew: boolean }) {
    if (busy || isDone(item)) return;
    setBusy(true);
    setError('');
    try {
      const { item: after } = await api<{ item: QuizItem }>('POST', `/quizzes/${id}/answers`, { question_id: item.id, ...body });
      setData((d) => d && { ...d, items: d.items.map((i) => (i.id === after.id ? after : i)) });
      if (cards) next();
    } catch (err) {
      setError(messageOf(err));
    }
    setBusy(false);
  }

  /** The next question without an answer, or the result. */
  function next() {
    const later = items.findIndex((i, n) => n > at && !isDone(i));
    setAt(later < 0 ? items.length : later);
  }

  async function remove() {
    setError('');
    try {
      await api('POST', `/quizzes/questions/${item.id}/remove`);
      const left = items.filter((i) => i.id !== item.id);
      setData({ quiz, items: left });
      const later = left.findIndex((i, n) => n >= at && !isDone(i));
      setAt(later < 0 ? left.length : later);
    } catch (err) {
      setError(messageOf(err));
    }
  }

  return (
    <div className="quiz">
      <Link to="/quiz">Back to quizzes</Link>
      <div className="heading">
        <h1>{quiz.title}</h1>
        {item && <span className="muted">{at + 1} of {items.length}</span>}
      </div>
      <div className="steps" aria-hidden="true">
        {items.map((i, n) => <i key={i.id} className={`${isDone(i) ? (i.correct ? 'right' : 'wrong') : ''}${n === at ? ' now' : ''}`} />)}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {items.length < asked && at === 0 && (
        <p className="muted">You asked for {asked}, but there was only enough clear text for {items.length} good {items.length === 1 ? 'question' : 'questions'}.</p>
      )}
      {!item ? <Result items={items} cards={cards} />
        : cards ? <Card key={item.id} item={item} busy={busy} onJudge={(knew) => answer({ knew })} onRemove={remove} />
        : <Choice key={item.id} item={item} busy={busy} last={!items.some((i, n) => n > at && !isDone(i))} onPick={(picked) => answer({ picked })} onNext={next} onRemove={remove} />}
    </div>
  );
}

/** Runs `onKey` for keys pressed outside of fields and buttons that use the key themselves. */
function useKeys(onKey: (key: string) => boolean) {
  const latest = useRef(onKey);
  useEffect(() => { latest.current = onKey; });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => {
      const own = (e.key === ' ' || e.key === 'Enter') && e.target instanceof HTMLElement && e.target.closest('button, a');
      if (!own && !e.ctrlKey && !e.metaKey && !e.altKey && latest.current(e.key)) e.preventDefault();
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
}

function Choice({ item, busy, last, onPick, onNext, onRemove }: {
  item: QuizItem; busy: boolean; last: boolean; onPick: (n: number) => void; onNext: () => void; onRemove: () => void;
}) {
  const done = isDone(item);
  useKeys((key) => {
    const n = ['1', '2', '3', '4'].indexOf(key);
    if (n >= 0 && !done) onPick(n);
    return n >= 0;
  });
  return (
    <article className="question">
      <h2>{item.question}</h2>
      <ol className="options">
        {item.options.map((option, n) => {
          const mark = !done ? '' : n === item.answer ? 'right' : n === item.picked ? 'wrong' : 'other';
          return (
            <li key={n}>
              <button className={mark} disabled={busy || done} onClick={() => onPick(n)}>
                <b aria-hidden="true">{mark === 'right' ? '✓' : mark === 'wrong' ? '✗' : n + 1}</b>
                <span>{option}{mark === 'right' && <span className="hidden"> (right answer)</span>}{mark === 'wrong' && <span className="hidden"> (your answer)</span>}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {done && (
        <div className="explain">
          <p role="status"><strong>{item.correct ? 'Right!' : 'Not quite.'}</strong>{!item.correct && ' This one will come back in your reviews.'}</p>
          <Proof item={item} />
          <div className="tools">
            <button className="primary" autoFocus onClick={onNext}>{last ? 'See your result' : 'Next question'}</button>
            <button className="quiet" onClick={onRemove}>This question is wrong, remove it</button>
          </div>
        </div>
      )}
    </article>
  );
}

function Card({ item, busy, onJudge, onRemove }: { item: QuizItem; busy: boolean; onJudge: (knew: boolean) => void; onRemove: () => void }) {
  const [turned, setTurned] = useState(false);
  useKeys((key) => {
    if (key === ' ' || key === 'Enter') setTurned(true);
    else if (turned && key === '1') onJudge(false);
    else if (turned && key === '2') onJudge(true);
    else return false;
    return true;
  });
  return (
    <>
      <div className={`flashcard${turned ? ' turned' : ''}`}>
        <button className="side front" disabled={turned} autoFocus onClick={() => setTurned(true)}>
          <span>{item.question}</span>
          <small>Think of the answer, then turn the card.</small>
        </button>
        {/* Not in the page until it is turned, so a screen reader doesn't give it away. */}
        {turned && (
          <div className="side back">
            <p role="status">{item.options[item.answer!]}</p>
            <Proof item={item} />
          </div>
        )}
      </div>
      {turned && (
        <div className="tools judge">
          <button disabled={busy} onClick={() => onJudge(false)}>I didn't know</button>
          <button className="primary" disabled={busy} autoFocus onClick={() => onJudge(true)}>I knew it</button>
          <button className="quiet" disabled={busy} onClick={onRemove}>This card is wrong, remove it</button>
        </div>
      )}
    </>
  );
}

function Proof({ item }: { item: QuizItem }) {
  return (
    <figure className="proof">
      <blockquote>{item.quote}</blockquote>
      <figcaption>
        <Link to={`/sources/${item.source_id}${item.page ? `?page=${item.page}` : ''}`}>{item.title}{item.page ? `, page ${item.page}` : ''}</Link>
      </figcaption>
    </figure>
  );
}

function Result({ items, cards }: { items: QuizItem[]; cards: boolean }) {
  const right = items.filter((i) => i.correct).length;
  const missed = items.filter((i) => isDone(i) && !i.correct);
  if (items.length === 0) return <p className="empty">There are no questions left in this quiz.</p>;
  return (
    <>
      <div className="result">
        <p><strong>{right}</strong> of {items.length} {cards ? 'known' : 'right'}</p>
        <p className="muted">{missed.length === 0 ? 'All of them. They come back later, to check that they stuck.' : 'The ones you missed are ready to review now.'}</p>
        <Link className="button primary" to="/quiz">{missed.length > 0 ? 'Go to reviews' : 'Back to quizzes'}</Link>
      </div>
      {missed.length > 0 && (
        <section>
          <h2>Worth another look</h2>
          <ul className="plain missed">
            {missed.map((i) => (
              <li key={i.id}><h3>{i.question}</h3><p>{i.options[i.answer!]}</p><Proof item={i} /></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
