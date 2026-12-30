import { useRef, useState, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, messageOf, sortLibrary, type Category, type Source } from './api.ts';

export interface Arrangement {
  categories: Category[];
  /** True after the app sorted the library, until the person decides. */
  can_go_back: boolean;
  can_sort: boolean;
}

const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const WAYS = [
  { by: 'subject', name: 'By subject', about: 'Like Biology, Maths or Japanese' },
  { by: 'kind', name: 'By type', about: 'Question banks, short notes, study material' },
  { by: 'rest', name: 'Only files without a category', about: 'Uses the categories you already have' },
] as const;

/** The library's files, grouped by category, with everything needed to rearrange them. */
export function Shelves({ sources, arrangement, reload }: { sources: Source[]; arrangement: Arrangement; reload: () => Promise<void> }) {
  const { categories, can_go_back, can_sort } = arrangement;
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<'new' | 'sort'>();
  const [sorting, setSorting] = useState<{ done: number; total: number }>();
  const [askingDelete, setAskingDelete] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef<AbortController>(undefined);

  // Files deleted meanwhile don't count.
  const chosen = sources.filter((s) => picked.has(s.id)).map((s) => s.id);

  /** Makes a change, then shows the library as the server has it. */
  async function change(work: () => Promise<unknown>) {
    setError('');
    try {
      await work();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    } finally {
      await reload().catch(() => {});
    }
  }

  async function move(category_id: string | null) {
    if (await change(() => api('POST', '/categories/move', { source_ids: chosen, category_id }))) setPicked(new Set());
  }

  async function removeChosen() {
    setAskingDelete(false);
    await change(async () => {
      for (const id of chosen) {
        await api('DELETE', `/sources/${id}`).catch((err) => {
          if (!(err instanceof ApiError && err.status === 404)) throw err; // already gone, for example deleted in another tab
        });
      }
    });
    // Files that could not be deleted stay selected, so trying again is one click.
  }

  async function create(name: string) {
    const made = await change(async () => {
      const { category } = await api<{ category: Category }>('POST', '/categories', { name });
      if (chosen.length > 0) await api('POST', '/categories/move', { source_ids: chosen, category_id: category.id });
    });
    if (made) {
      setOpen(undefined);
      setPicked(new Set());
    }
  }

  async function sort(by: (typeof WAYS)[number]['by']) {
    const controller = new AbortController();
    stop.current = controller;
    setOpen(undefined);
    setSorting({ done: 0, total: 0 });
    await change(() => sortLibrary(by, controller.signal, setSorting).catch((err) => { if (!controller.signal.aborted) throw err; }));
    setSorting(undefined);
    setPicked(new Set());
  }

  function toggle(id: string) {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setAskingDelete(false); // the question named another number of files
    setPicked(next);
  }

  const list = (files: Source[]) => (
    <ul className="sources cards">
      {files.map((s) => (
        <li key={s.id} className={`${s.type}${picked.has(s.id) ? ' picked' : ''}`}>
          <label className="pick"><input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Select ${s.title}`} /></label>
          <Link to={`/sources/${s.id}`}>
            <span className={`kind ${s.type}`}>{s.type === 'pdf' ? 'PDF' : 'Note'}</span>
            <span className="title">{s.title}</span>
            <span className={s.status === 'failed' ? 'preview problem' : 'preview'}>
              {s.status === 'failed' ? `Not searchable. ${s.problem}` : s.status === 'ready' ? s.preview : 'Being read. Long books, scans and handwriting can take a few minutes.'}
            </span>
            <span className="meta">
              {formatDate(s.added_at)}
              {s.file_size !== null && ` · ${formatSize(s.file_size)}`}
            </span>
          </Link>
          {s.status === 'failed' && <button className="link again" aria-label={`Try to read ${s.title} again`} onClick={() => change(() => api('POST', `/sources/${s.id}/retry`))}>Try again</button>}
        </li>
      ))}
    </ul>
  );
  const loose = sources.filter((s) => !categories.some((c) => c.id === s.category_id));

  return (
    <>
      <div className="tools">
        <button disabled={Boolean(sorting)} aria-expanded={open === 'new'} onClick={() => setOpen(open === 'new' ? undefined : 'new')}>New category</button>
        {can_sort && (
          <button disabled={Boolean(sorting)} aria-expanded={open === 'sort'} onClick={() => setOpen(open === 'sort' ? undefined : 'sort')}>Sort for me</button>
        )}
      </div>

      {open === 'new' && (
        <NameForm label={chosen.length > 0 ? `Name of the new category for ${count(chosen.length)}` : 'Name of the new category'} save={create} cancel={() => setOpen(undefined)} />
      )}
      {open === 'sort' && (
        <div className="panel">
          <p>The AI reads a little of each file and makes the categories. You can go back to how it was afterwards.</p>
          <div className="ways">
            {WAYS.filter((w) => w.by !== 'rest' || (categories.length > 0 && loose.length > 0)).map((w) => (
              <button key={w.by} onClick={() => sort(w.by)}><span>{w.name}<small>{w.about}</small></span></button>
            ))}
          </div>
        </div>
      )}
      {sorting && (
        <div className="panel row" role="status">
          <span>{sorting.done === 0 ? 'Starting the AI. The first time takes about half a minute…' : `Sorting your library… ${Math.round((sorting.done / sorting.total) * 100)}%`}</span>
          <button onClick={() => stop.current?.abort()}>Stop</button>
        </div>
      )}
      {can_go_back && !sorting && (
        <div className="panel">
          <p><strong>Your library was sorted.</strong> Rename categories or move files if something is off. Your old arrangement is saved until you decide.</p>
          <div className="tools">
            <button className="primary" onClick={() => change(() => api('POST', '/categories/keep'))}>Keep this</button>
            <button onClick={() => change(() => api('POST', '/categories/go-back'))}>Go back to the old arrangement</button>
          </div>
        </div>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {categories.map((c) => {
        const files = sources.filter((s) => s.category_id === c.id);
        return (
          <section key={c.id} className="shelf">
            <ShelfHeading category={c} files={files.length} change={change} />
            {files.length > 0 ? list(files) : <p className="muted">Nothing here yet. Select files and move them here.</p>}
          </section>
        );
      })}
      {categories.length === 0 ? list(loose) : loose.length > 0 && (
        <section className="shelf">
          <div className="heading"><h2>No category <span className="muted">{loose.length}</span></h2></div>
          {list(loose)}
        </section>
      )}

      {chosen.length > 0 && !sorting && (
        <div className="selection" role="region" aria-label="Selected files">
          {askingDelete ? (<>
            <strong>Delete {count(chosen.length)} permanently?</strong>
            <button className="danger" onClick={removeChosen}>Delete {count(chosen.length)}</button>
            <button autoFocus onClick={() => setAskingDelete(false)}>Cancel</button>
          </>) : (<>
            <strong>{count(chosen.length)} selected</strong>
            <select aria-label="Move to" value="" onChange={(e) => move(e.target.value === 'none' ? null : e.target.value)}>
              <option value="" disabled>Move to…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              <option value="none">No category</option>
            </select>
            <button onClick={() => { setOpen('new'); window.scrollTo({ top: 0 }); }}>New category</button>
            <button className="quiet" onClick={() => setPicked(new Set())}>Clear</button>
            <button className="quiet danger" onClick={() => setAskingDelete(true)}>Delete</button>
          </>)}
        </div>
      )}
    </>
  );
}

const count = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

function ShelfHeading({ category, files, change }: { category: Category; files: number; change: (work: () => Promise<unknown>) => Promise<boolean> }) {
  const [mode, setMode] = useState<'rename' | 'delete'>();
  const url = `/categories/${category.id}`;
  if (mode === 'rename') {
    return (
      <NameForm label="Category name" start={category.name} cancel={() => setMode(undefined)}
        save={async (name) => { if (await change(() => api('PUT', url, { name }))) setMode(undefined); }} />
    );
  }
  if (mode === 'delete') {
    return (
      <div className="confirm">
        <span>Delete “{category.name}”? {files > 0 && 'Its files stay in your library.'}</span>
        <button className="danger" onClick={() => change(() => api('DELETE', url))}>Delete category</button>
        <button onClick={() => setMode(undefined)}>Cancel</button>
      </div>
    );
  }
  return (
    <div className="heading">
      <h2>{category.name} <span className="muted">{files}</span></h2>
      <button className="link" onClick={() => setMode('rename')} aria-label={`Rename ${category.name}`}>Rename</button>
      <button className="link" onClick={() => setMode('delete')} aria-label={`Delete category ${category.name}`}>Delete</button>
    </div>
  );
}

function NameForm({ label, start = '', save, cancel }: { label: string; start?: string; save: (name: string) => Promise<void>; cancel: () => void }) {
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  async function submit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    await save(name);
    setBusy(false);
  }
  return (
    <form className="name-form" onSubmit={submit}>
      <label>{label}<input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus onFocus={(e) => e.target.select()} /></label>
      <button className="primary" disabled={busy || !name.trim()}>Save</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </form>
  );
}
