import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, checkSyllabus, messageOf, UPLOADS, uploadFile, type Source, type Syllabus, type SyllabusTopic } from './api.ts';

const MARKS = {
  covered: { sign: '✓', name: 'Explained' },
  mentioned: { sign: '~', name: 'Only mentioned' },
  missing: { sign: '✗', name: 'Nothing found' },
  unknown: { sign: '?', name: 'Not checked yet' },
};
type State = keyof typeof MARKS;
const stateOf = (t: SyllabusTopic): State => t.state ?? 'unknown';

/** Which topics of a syllabus the person's notes explain, and which are missing. */
export function SyllabusPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [list, setList] = useState<Syllabus[]>();
  const [available, setAvailable] = useState(true);
  const [sources, setSources] = useState<Source[]>([]);
  const [topics, setTopics] = useState<SyllabusTopic[]>();
  const [busy, setBusy] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState('');
  const stop = useRef<AbortController>(undefined);
  const shown = list?.find((s) => s.id === id) ?? list?.[0];

  const loadList = async () => {
    const r = await api<{ syllabuses: Syllabus[]; available: boolean }>('GET', '/syllabuses');
    setList(r.syllabuses);
    setAvailable(r.available);
  };
  const loadTopics = async (which: string) => setTopics((await api<{ topics: SyllabusTopic[] }>('GET', `/syllabuses/${which}`)).topics);

  useEffect(() => {
    Promise.all([loadList(), api<{ sources: Source[] }>('GET', '/sources').then((r) => setSources(r.sources))]).catch((err) => setError(messageOf(err)));
    return () => stop.current?.abort();
  }, []);
  useEffect(() => {
    setTopics(undefined);
    if (shown) loadTopics(shown.id).catch((err) => setError(messageOf(err)));
  }, [shown?.id]);

  /** Reads a new syllabus, or checks a known one again. */
  async function run(what: { source_id: string } | { id: string }) {
    const controller = new AbortController();
    stop.current = controller;
    setError('');
    setBusy('Reading the syllabus…');
    try {
      const made = await checkSyllabus(what, controller.signal, ({ step, done, total }) => {
        setBusy(step === 'read' ? 'Reading the syllabus…' : `Looking for topic ${done + 1} of ${total} in your files…`);
        setProgress(step === 'check' ? { done, total } : undefined);
      });
      await loadList();
      await loadTopics(made);
      setChoosing(false);
      navigate(`/syllabus/${made}`, { replace: true });
    } catch (err) {
      if (!controller.signal.aborted) setError(messageOf(err));
      await loadList().catch(() => {});
    }
    if (stop.current === controller) {
      setBusy('');
      setProgress(undefined);
    }
  }

  async function upload(file: File) {
    const controller = new AbortController();
    stop.current = controller;
    setError('');
    setBusy(`Uploading ${file.name}…`);
    try {
      let { source } = await uploadFile([file], () => {});
      setSources((s) => [source, ...s]);
      setBusy(`Reading ${file.name}…`);
      while (source.status === 'queued' || source.status === 'processing') {
        await new Promise((r) => setTimeout(r, 1000));
        if (controller.signal.aborted) return;
        source = (await api<{ source: Source }>('GET', `/sources/${source.id}`)).source;
      }
      if (source.status === 'failed') throw new Error(source.problem ?? 'That file could not be read.');
      await run({ source_id: source.id });
    } catch (err) {
      if (!controller.signal.aborted) setError(messageOf(err));
      setBusy('');
    }
  }

  async function change(work: () => Promise<unknown>) {
    setError('');
    try {
      await work();
      await loadList();
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  }

  if (!list) return <><h1>Syllabus</h1>{error ? <p className="error" role="alert">{error}</p> : <p>Loading…</p>}</>;
  const picking = choosing || list.length === 0;
  return (
    <div className="syllabus">
      <div className="heading">
        <h1>Syllabus</h1>
        {list.length > 1 && (
          <select className="which" aria-label="Which syllabus" value={shown?.id} disabled={Boolean(busy)} onChange={(e) => navigate(`/syllabus/${e.target.value}`)}>
            {list.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
        {list.length > 0 && !choosing && <button disabled={Boolean(busy)} onClick={() => setChoosing(true)}>Another syllabus</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {busy && (
        <div className="panel making">
          {progress && <progress aria-label="Topics checked" max={progress.total} value={progress.done} />}
          <span role="status">{busy}</span>
          <button onClick={() => { stop.current?.abort(); setBusy(''); setProgress(undefined); }}>Stop</button>
        </div>
      )}
      {!available && <p className="empty">Checking a syllabus needs the AI model, which isn't set up on this server yet. The README explains how.</p>}
      {available && picking && !busy && (
        <Chooser
          sources={sources.filter((s) => s.status === 'ready' && !list.some((y) => y.source_id === s.id))}
          onPick={(source_id) => run({ source_id })}
          onUpload={upload}
          onCancel={list.length > 0 ? () => setChoosing(false) : undefined}
        />
      )}
      {shown && !picking && (
        <Coverage
          key={shown.id}
          syllabus={shown}
          topics={topics}
          busy={Boolean(busy)}
          onCheck={() => run({ id: shown.id })}
          onAdd={(unit, name) => change(async () => setTopics((await api<{ topics: SyllabusTopic[] }>('POST', `/syllabuses/${shown.id}/topics`, { unit, name })).topics))}
          onRemoveTopic={(topic) => change(async () => {
            await api('DELETE', `/syllabuses/${shown.id}/topics/${topic}`);
            setTopics((all) => all?.filter((t) => t.id !== topic));
          })}
          onRemove={() => change(() => api('DELETE', `/syllabuses/${shown.id}`))}
        />
      )}
    </div>
  );
}

function Chooser({ sources, onPick, onUpload, onCancel }: { sources: Source[]; onPick: (id: string) => void; onUpload: (file: File) => void; onCancel?: () => void }) {
  const [chosen, setChosen] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  // Files that look like a syllabus come first.
  const sorted = [...sources].sort((a, b) => Number(/syllab|curricul/i.test(b.title)) - Number(/syllab|curricul/i.test(a.title)));
  return (
    <div className="panel chooser">
      <h2>Do you have notes for everything?</h2>
      <p className="muted">Give me your syllabus. I'll list its topics and look for each one in your library, so you can see what's missing before the exam does.</p>
      <div className="tools">
        <button className="primary" onClick={() => picker.current?.click()}>Upload a syllabus</button>
        <input ref={picker} type="file" accept={UPLOADS} hidden onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onUpload(file); }} />
        <Link className="button" to="/notes/new">Paste it into a note</Link>
        {onCancel && <button className="quiet" onClick={onCancel}>Cancel</button>}
      </div>
      {sorted.length > 0 && (
        <form onSubmit={(e: SubmitEvent) => { e.preventDefault(); onPick(chosen || sorted[0].id); }}>
          <label>Or choose one from your library
            <select value={chosen || sorted[0].id} onChange={(e) => setChosen(e.target.value)}>{sorted.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}</select>
          </label>
          <button>Check this one</button>
        </form>
      )}
    </div>
  );
}

function Coverage({ syllabus, topics, busy, onCheck, onAdd, onRemoveTopic, onRemove }: {
  syllabus: Syllabus; topics?: SyllabusTopic[]; busy: boolean;
  onCheck: () => void; onAdd: (unit: string, name: string) => Promise<boolean>; onRemoveTopic: (id: string) => void; onRemove: () => void;
}) {
  const [only, setOnly] = useState<State>();
  const [asking, setAsking] = useState(false);
  if (!topics) return <p>Loading…</p>;
  const count = (state: State) => topics.filter((t) => stateOf(t) === state).length;
  const units = [...new Set(topics.map((t) => t.unit))];
  const percent = topics.length > 0 ? Math.round((count('covered') / topics.length) * 100) : 0;
  return (
    <>
      <div className="panel summary">
        <p><strong>{percent}%</strong> of <Link to={`/sources/${syllabus.source_id}`}>{syllabus.title}</Link> is explained in your notes.</p>
        <span className="parts" aria-hidden="true">
          {(['covered', 'mentioned', 'missing', 'unknown'] as const).map((s) => count(s) > 0 && <i key={s} className={s} style={{ flexGrow: count(s) }} />)}
        </span>
        <div className="tools">
          {(Object.keys(MARKS) as State[]).map((s) => count(s) > 0 && (
            <button key={s} className={`filter ${s}`} aria-pressed={only === s} onClick={() => setOnly(only === s ? undefined : s)}><b aria-hidden="true">{MARKS[s].sign}</b>{MARKS[s].name} {count(s)}</button>
          ))}
        </div>
        <p className="muted">It counts as explained when one of your files says something real about the topic. It doesn't mean every detail is there, and the AI can be wrong, so look at the sentence.</p>
        {syllabus.outdated && !busy && <p><strong>Your library has changed since this check.</strong></p>}
        <div className="tools">
          <button className={syllabus.outdated ? 'primary' : undefined} disabled={busy} onClick={onCheck}>Check again</button>
          {asking ? (
            <>
              <button className="danger" onClick={onRemove}>Remove this check</button>
              <button autoFocus onClick={() => setAsking(false)}>Keep</button>
              <span className="muted">The file stays in your library.</span>
            </>
          ) : <button className="quiet" disabled={busy} onClick={() => setAsking(true)}>Remove</button>}
        </div>
      </div>
      {units.map((unit) => {
        const all = topics.filter((t) => t.unit === unit);
        const visible = all.filter((t) => !only || stateOf(t) === only);
        if (visible.length === 0) return null;
        return (
          <section key={unit}>
            <h2>{unit || 'Topics'} <span className="muted">{all.filter((t) => t.state === 'covered').length} of {all.length}</span></h2>
            <ul className="plain topic-list">
              {visible.map((t) => <Topic key={t.id} topic={t} busy={busy} onRemove={() => onRemoveTopic(t.id)} />)}
            </ul>
            {!only && <AddTopic busy={busy} onAdd={(name) => onAdd(unit, name)} />}
          </section>
        );
      })}
    </>
  );
}

function Topic({ topic: t, busy, onRemove }: { topic: SyllabusTopic; busy: boolean; onRemove: () => void }) {
  const state = stateOf(t);
  return (
    <li className={state}>
      <b className="mark" title={MARKS[state].name}><span aria-hidden="true">{MARKS[state].sign}</span><span className="hidden">{MARKS[state].name}:</span></b>
      <div>
        <strong>{t.name}</strong>
        {t.quote && <q>{t.quote}</q>}
        {t.source_id && <Link to={`/sources/${t.source_id}${t.page ? `?page=${t.page}` : ''}`}>{t.title}{t.page ? `, page ${t.page}` : ''}</Link>}
      </div>
      <button className="quiet" disabled={busy} aria-label={`Remove ${t.name}`} title="Remove this topic" onClick={onRemove}>×</button>
    </li>
  );
}

function AddTopic({ busy, onAdd }: { busy: boolean; onAdd: (name: string) => Promise<boolean> }) {
  const [name, setName] = useState<string>();
  const [saving, setSaving] = useState(false);
  if (name === undefined) return <button className="link" disabled={busy} onClick={() => setName('')}>Add a topic</button>;
  async function save(event: SubmitEvent) {
    event.preventDefault();
    setSaving(true);
    if (await onAdd(name!)) setName(undefined);
    setSaving(false);
  }
  return (
    <form className="add-topic" onSubmit={save}>
      <input aria-label="New topic" placeholder="Topic" maxLength={160} required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      <button className="primary" disabled={saving || !name.trim()}>{saving ? 'Checking…' : 'Add'}</button>
      <button type="button" onClick={() => setName(undefined)}>Cancel</button>
    </form>
  );
}
