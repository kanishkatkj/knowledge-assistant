import { useEffect, useState, type MouseEvent, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Conversation } from './api.ts';

interface Props {
  conversations: Conversation[];
  current?: string;
  /** Called before moving to another conversation. Can stop the move with preventDefault. */
  onLeave: (event: MouseEvent, to: string) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<void>;
}

/** The sidebar with earlier conversations, newest first. */
export function History({ conversations, current, onLeave, onRename, onDelete }: Props) {
  // Only matters on small screens, where the list would push the chat off the page.
  const [shown, setShown] = useState(false);
  useEffect(() => setShown(false), [current]);

  return (
    <aside className={`history${shown ? ' shown' : ''}`} aria-label="Conversations">
      <div className="history-top">
        <Link className="button" to="/ask" onClick={(e) => { onLeave(e, '/ask'); setShown(false); }}>New conversation</Link>
        <button type="button" className="history-toggle" aria-expanded={shown} onClick={() => setShown(!shown)}>
          Earlier{conversations.length > 0 && ` (${conversations.length})`}
        </button>
      </div>
      <nav aria-label="Earlier conversations">
        {conversations.length === 0 && <p className="muted">Your conversations will be listed here.</p>}
        {groupByAge(conversations).map(([name, items]) => (
          <section key={name}>
            <h2>{name}</h2>
            <ul>
              {items.map((c) => (
                <Row key={c.id} conversation={c} active={c.id === current} onLeave={onLeave} onRename={onRename} onDelete={onDelete} />
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </aside>
  );
}

function Row({ conversation: c, active, onLeave, onRename, onDelete }: Omit<Props, 'conversations' | 'current'> & { conversation: Conversation; active: boolean }) {
  const [mode, setMode] = useState<'rename' | 'delete'>();
  const [title, setTitle] = useState('');

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (await onRename(c.id, title)) setMode(undefined);
  }

  if (mode === 'rename') {
    return (
      <li className="editing">
        <form onSubmit={save} onKeyDown={(e) => { if (e.key === 'Escape') setMode(undefined); }}>
          <input aria-label="Conversation name" value={title} maxLength={100} required autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setTitle(e.target.value)} />
          <button className="primary" disabled={!title.trim()}>Save</button>
          <button type="button" onClick={() => setMode(undefined)}>Cancel</button>
        </form>
      </li>
    );
  }
  if (mode === 'delete') {
    return (
      <li className="editing">
        <span>Delete “{c.title}”?</span>
        <button type="button" className="danger" onClick={() => onDelete(c.id)}>Delete</button>
        <button type="button" autoFocus onClick={() => setMode(undefined)}>Cancel</button>
      </li>
    );
  }
  return (
    <li className={active ? 'active' : undefined}>
      <Link to={`/ask/${c.id}`} title={c.title} aria-current={active ? 'page' : undefined} onClick={(e) => { if (!active) onLeave(e, `/ask/${c.id}`); }}>{c.title}</Link>
      <button type="button" aria-label={`Rename ${c.title}`} title="Rename" onClick={() => { setTitle(c.title); setMode('rename'); }}>
        <Icon path="M4 20h4L19 9l-4-4L4 16v4Z" />
      </button>
      <button type="button" aria-label={`Delete ${c.title}`} title="Delete" onClick={() => setMode('delete')}>
        <Icon path="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
      </button>
    </li>
  );
}

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

function groupByAge(conversations: Conversation[]) {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const day = 24 * 60 * 60 * 1000;
  const groups = new Map<string, Conversation[]>();
  for (const c of conversations) {
    const at = Date.parse(c.last_used);
    const name = at >= midnight ? 'Today' : at >= midnight - day ? 'Yesterday' : at >= midnight - 7 * day ? 'Last 7 days' : 'Older';
    groups.set(name, [...(groups.get(name) ?? []), c]);
  }
  return [...groups];
}
