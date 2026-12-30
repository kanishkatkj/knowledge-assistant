import { useEffect, useRef, useState, type MouseEvent, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ask, messageOf, type Citation, type Conversation, type Exchange } from './api.ts';
import { History } from './History.tsx';

export function AskPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [available, setAvailable] = useState(true);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [draft, setDraft] = useState('');
  // The question being answered now
  const [live, setLive] = useState<{ question: string; status: string; text: string; citations: Citation[] }>();
  // Where the person wants to go while an answer is still being written
  const [leavingTo, setLeavingTo] = useState<string>();
  const [error, setError] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController>(undefined);
  // The conversation already on screen, so that saving a new one doesn't load it again
  const loaded = useRef<string>(undefined);

  const loadList = () =>
    api<{ conversations: Conversation[]; available: boolean }>('GET', '/conversations')
      .then((r) => { setConversations(r.conversations); setAvailable(r.available); })
      .catch((err) => setError(messageOf(err)));

  useEffect(() => {
    void loadList();
    return () => stop.current?.abort();
  }, []);

  useEffect(() => {
    if (id === loaded.current) return;
    stop.current?.abort();
    loaded.current = id;
    setExchanges([]);
    setLive(undefined);
    setLeavingTo(undefined);
    setError('');
    if (!id) return;
    api<{ exchanges: Exchange[] }>('GET', `/conversations/${id}`)
      .then((r) => {
        if (loaded.current !== id) return;
        setExchanges(r.exchanges);
        toEnd();
      })
      .catch((err) => loaded.current === id && setError(messageOf(err)));
  }, [id]);

  /** Shows the newest part, once it has been drawn. */
  const toEnd = () => requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'end' }));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const question = draft.trim();
    if (!question || live) return;
    const controller = new AbortController();
    stop.current = controller;
    setDraft('');
    setError('');
    setLive({ question, status: 'Starting…', text: '', citations: [] });
    toEnd();
    try {
      const done = await ask(question, id, controller.signal, (event) => {
        if (controller.signal.aborted) return;
        setLive((now) => {
          if (!now) return now;
          if (event.type === 'status') return { ...now, status: event.text };
          if (event.type === 'citations') return { ...now, citations: event.citations };
          return { ...now, text: now.text + event.text };
        });
      });
      if (controller.signal.aborted) return;
      setExchanges((list) => [...list, done.exchange]);
      setLive(undefined);
      setLeavingTo(undefined);
      if (!id) {
        loaded.current = done.conversation_id;
        navigate(`/ask/${done.conversation_id}`, { replace: true });
      }
      void loadList(); // this conversation is now the newest
    } catch (err) {
      if (stop.current !== controller) return;
      setLive(undefined);
      setLeavingTo(undefined);
      setDraft(question); // so it doesn't have to be typed again
      if (!controller.signal.aborted) setError(messageOf(err));
    }
  }

  async function remove(which: string) {
    try {
      await api('DELETE', `/conversations/${which}`);
      setConversations((list) => list.filter((c) => c.id !== which));
      if (which === id) navigate('/ask');
    } catch (err) {
      setError(messageOf(err));
    }
  }

  async function rename(which: string, title: string) {
    try {
      await api('PUT', `/conversations/${which}`, { title });
      setConversations((list) => list.map((c) => (c.id === which ? { ...c, title: title.trim() } : c)));
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  }

  /** Leaving stops the answer, so that must not happen by accident. */
  function leave(event: MouseEvent, to: string) {
    if (!live) return;
    event.preventDefault();
    setLeavingTo(to);
  }

  function leaveAnyway() {
    const writing = stop.current;
    stop.current = undefined; // so the question isn't put back into the box of the next conversation
    writing?.abort();
    setLive(undefined);
    setLeavingTo(undefined);
    navigate(leavingTo!);
  }

  return (
    <div className="ask-layout">
      <History conversations={conversations} current={id} onLeave={leave} onRename={rename} onDelete={remove} />
      <div className="ask-main">
        <h1>Ask</h1>

        {!available && <p className="empty">The AI model isn't set up on this server yet. The README explains how.</p>}
        {available && exchanges.length === 0 && !live && !error && (
          <p className="muted">
            Answers come only from your own notes and files, with links to the pages they used. The AI can still make
            mistakes, so check the page when it matters.
          </p>
        )}

        {exchanges.map((e, i) => (
          <article className="exchange" key={i}>
            <h2>{e.question}</h2>
            <Answer text={e.answer} citations={e.citations} />
            <Sources citations={e.citations} />
          </article>
        ))}

        {live && (
          <article className="exchange">
            <h2>{live.question}</h2>
            {live.text ? <Answer text={live.text} citations={live.citations} /> : <p role="status" className="muted">{live.status}</p>}
          </article>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        {leavingTo && live && (
          <div className="panel" role="alert">
            <p>An answer is still being written. If you leave now, it won't be saved.</p>
            <div className="tools">
              <button autoFocus onClick={() => setLeavingTo(undefined)}>Stay</button>
              <button className="danger" onClick={leaveAnyway}>Leave anyway</button>
            </div>
          </div>
        )}

        {available && (
          <form className="search ask" onSubmit={submit}>
            <input
              aria-label="Your question"
              placeholder={exchanges.length > 0 ? 'Ask a follow-up' : 'Ask about something you saved'}
              maxLength={1000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            {live ? (
              <button type="button" onClick={() => stop.current?.abort()}>Stop</button>
            ) : (
              <button className="primary" disabled={!draft.trim()}>Ask</button>
            )}
          </form>
        )}

        <div ref={end} />
      </div>
    </div>
  );
}

const linkTo = (c: Citation) => `/sources/${c.source_id}${c.page ? `?page=${c.page}` : ''}`;
const pagesOf = (c: Citation) => (c.last_page ? `, pages ${c.page} to ${c.last_page}` : c.page ? `, page ${c.page}` : '');
const nameOf = (c: Citation) => c.title + pagesOf(c);

/** Shows the answer as text, with **bold**, lists, and [1] turned into links. */
function Answer({ text, citations }: { text: string; citations: Citation[] }) {
  return (
    <div className="answer">
      {text.split(/(\[\d+\]|\*\*[^*\n]+\*\*)/).map((part, i) => {
        const number = /^\[(\d+)\]$/.exec(part)?.[1];
        const citation = citations.find((c) => c.number === Number(number));
        if (citation) return <Link key={i} className="cite" to={linkTo(citation)} title={nameOf(citation)}>{number}</Link>;
        if (number) return null;
        if (part.startsWith('**') && part.endsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
        return part;
      })}
    </div>
  );
}

function Sources({ citations }: { citations: Citation[] }) {
  if (citations.length === 0) return null;
  return (
    <ul className="plain cited">
      {citations.map((c) => <li key={c.number}><span className="cite">{c.number}</span> <Link to={linkTo(c)}>{nameOf(c)}</Link></li>)}
    </ul>
  );
}
