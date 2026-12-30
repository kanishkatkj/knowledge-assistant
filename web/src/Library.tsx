import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, isPicture, messageOf, UPLOADS, uploadFile, type Source } from './api.ts';
import { SearchBox } from './SearchPage.tsx';
import { Shelves, type Arrangement } from './Shelves.tsx';

const MAX_MB = 500;
const MAX_PICTURES = 50;

export function Library() {
  const [sources, setSources] = useState<Source[]>();
  const [arrangement, setArrangement] = useState<Arrangement>();
  const [uploading, setUploading] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  /** Several pictures were chosen, and the person decides whether they belong together. */
  const [pictures, setPictures] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);

  async function load() {
    const [files, shelves] = await Promise.all([api<{ sources: Source[] }>('GET', '/sources'), api<Arrangement>('GET', '/categories')]);
    setSources(files.sources);
    setArrangement(shelves);
  }
  useEffect(() => { load().catch((err) => setError(messageOf(err))); }, []);

  // While something is being read, check on it every two seconds.
  const waiting = sources?.some((s) => s.status === 'queued' || s.status === 'processing');
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      api<{ sources: Source[] }>('GET', '/sources')
        .then((r) => setSources(r.sources))
        .catch(() => {}); // the next check may work
    }, 2000);
    return () => clearInterval(timer);
  }, [waiting]);

  function choose(files: File[]) {
    const chosen = files.filter(isPicture);
    if (chosen.length < 2) return void upload(files.map((f) => [f]));
    // Photos of pages are named by number, and 10 comes after 9.
    setPictures(chosen.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })));
    const others = files.filter((f) => !isPicture(f));
    if (others.length > 0) void upload(others.map((f) => [f]));
  }

  /** Each group becomes one file in the library. */
  async function upload(groups: File[][], title = '') {
    setError('');
    setNotice('');
    const failed: string[] = [];
    const notices: string[] = [];
    for (const files of groups) {
      const name = title || files[0].name;
      if (files.reduce((sum, f) => sum + f.size, 0) > MAX_MB * 1024 * 1024) {
        failed.push(`${name}: over ${MAX_MB} MB.`);
        continue;
      }
      setUploading(`Uploading ${name}…`);
      try {
        const { source, notice: about } = await uploadFile(files, (percent) =>
          setUploading(percent < 100 ? `Uploading ${name}… ${percent}%` : `Saving ${name}…`), title);
        setSources((list) => [source, ...(list ?? [])]);
        if (about) notices.push(`${source.title}: ${about}`);
      } catch (err) {
        failed.push(`${name}: ${messageOf(err)}`);
      }
    }
    setUploading('');
    setError(failed.join(' '));
    setNotice(notices.join(' '));
  }

  return (
    <>
      <div className="heading">
        <h1>Library</h1>
        <button disabled={Boolean(uploading)} title="PDFs, pictures and Word files" onClick={() => picker.current?.click()}>Upload files</button>
        <Link className="button primary" to="/notes/new">New note</Link>
        <input
          ref={picker}
          type="file"
          accept={UPLOADS}
          multiple
          hidden
          onChange={(e) => {
            choose([...(e.target.files ?? [])]);
            e.target.value = ''; // lets the same file be chosen again
          }}
        />
      </div>
      {uploading && <p role="status">{uploading}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <div className="panel row" role="status"><p>{notice}</p><button onClick={() => setNotice('')}>OK</button></div>}
      {pictures.length > 0 && (
        <Together
          pictures={pictures}
          busy={Boolean(uploading)}
          onTogether={(title) => { setPictures([]); void upload([pictures], title); }}
          onApart={() => { setPictures([]); void upload(pictures.map((p) => [p])); }}
          onCancel={() => setPictures([])}
        />
      )}
      {!sources && !error && <p>Loading…</p>}

      {sources && sources.length > 0 && (
        <SearchBox />
      )}
      {sources?.length === 0 && (
        <p className="empty">Your library is empty. Write a note, or upload PDFs, pictures of pages and Word files.</p>
      )}

      {sources && arrangement && (sources.length > 0 || arrangement.categories.length > 0) && (
        <Shelves sources={sources} arrangement={arrangement} reload={load} />
      )}
    </>
  );
}

function Together({ pictures, busy, onTogether, onApart, onCancel }: {
  pictures: File[]; busy: boolean; onTogether: (title: string) => void; onApart: () => void; onCancel: () => void;
}) {
  const [title, setTitle] = useState('');
  const tooMany = pictures.length > MAX_PICTURES;
  return (
    <form className="panel together" onSubmit={(e: SubmitEvent) => { e.preventDefault(); onTogether(title.trim()); }}>
      <h2>Do these {pictures.length} pictures belong together?</h2>
      <p className="muted">Pages of the same notes are easier to read as one file. They're put in order by name, starting with {pictures[0].name}.</p>
      <label>Name of the file<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required autoFocus placeholder="For example, Chapter 3 notes" /></label>
      {tooMany && <p className="error">Up to {MAX_PICTURES} pictures fit in one file.</p>}
      <div className="tools">
        <button className="primary" disabled={busy || tooMany || !title.trim()}>Make one file</button>
        <button type="button" disabled={busy} onClick={onApart}>Keep them separate</button>
        <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
