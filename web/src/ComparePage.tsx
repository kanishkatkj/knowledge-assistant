import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, type Comparison, type Side } from './api.ts';

interface Found {
  comparisons: Comparison[];
  /** How many passages and claims are still waiting. */
  left: number;
  available: boolean;
}

/** Where the person's own sources agree and disagree, found in the background. */
export function ComparePage() {
  const [found, setFound] = useState<Found>();
  const [error, setError] = useState('');

  const load = () => api<Found>('GET', '/comparisons').then(setFound);
  useEffect(() => { load().catch((err) => setError(messageOf(err))); }, []);

  // While there is work left, look for new results every few seconds.
  const working = Boolean(found?.available && found.left > 0);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => load().catch(() => {}), 4000);
    return () => clearInterval(timer);
  }, [working]);

  async function hide(id: string) {
    setError('');
    try {
      await api('POST', `/comparisons/${id}/hide`);
      setFound((f) => f && { ...f, comparisons: f.comparisons.filter((c) => c.id !== id) });
    } catch (err) {
      setError(messageOf(err));
    }
  }

  const conflicts = found?.comparisons.filter((c) => c.relation === 'conflict') ?? [];
  const agreements = found?.comparisons.filter((c) => c.relation === 'agree') ?? [];

  return (
    <>
      <div className="heading"><h1>Compare</h1></div>
      <p className="muted">
        Where your sources disagree or back each other up. The quotes are exact, but the AI can misjudge them, so remove
        any that are wrong.
      </p>
      {error && <p className="error" role="alert">{error}</p>}
      {!found && !error && <p>Loading…</p>}
      {found && !found.available && <p className="empty">The AI model isn't set up on this server yet. The README explains how.</p>}
      {working && <p role="status">Still comparing. New results will show up here.</p>}
      {found?.available && !working && found.comparisons.length === 0 && (
        <p className="empty">Nothing to show yet. Add at least two notes or files about the same topic.</p>
      )}
      {conflicts.length > 0 && <List title="They disagree" items={conflicts} hide={hide} />}
      {agreements.length > 0 && <List title="They agree" items={agreements} hide={hide} />}
    </>
  );
}

function List({ title, items, hide }: { title: string; items: Comparison[]; hide: (id: string) => void }) {
  return (
    <section>
      <h2>{title}</h2>
      <ul className="plain">
        {items.map((c) => (
          <li key={c.id} className="comparison">
            <Quote side={c.a} />
            <Quote side={c.b} />
            <button className="link" onClick={() => hide(c.id)}>This is wrong, remove it</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Quote({ side }: { side: Side }) {
  return (
    <figure>
      <blockquote>{side.quote}</blockquote>
      <figcaption>
        <Link to={`/sources/${side.source_id}${side.page ? `?page=${side.page}` : ''}`}>
          {side.title}{side.page ? `, page ${side.page}` : ''}
        </Link>
      </figcaption>
    </figure>
  );
}
