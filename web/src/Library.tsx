import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, uploadPdf, type Source } from './api.ts';
import { SearchBox } from './SearchPage.tsx';
import { Shelves, type Arrangement } from './Shelves.tsx';

const MAX_PDF_MB = 500;

export function Library() {
  const [sources, setSources] = useState<Source[]>();
  const [arrangement, setArrangement] = useState<Arrangement>();
  const [uploading, setUploading] = useState('');
  const [error, setError] = useState('');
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

  async function upload(files: File[]) {
    setError('');
    const failed: string[] = [];
    for (const file of files) {
      if (file.size > MAX_PDF_MB * 1024 * 1024) {
        failed.push(`${file.name}: over ${MAX_PDF_MB} MB.`);
        continue;
      }
      setUploading(`Uploading ${file.name}…`);
      try {
        const source = await uploadPdf(file, (percent) =>
          setUploading(percent < 100 ? `Uploading ${file.name}… ${percent}%` : `Saving ${file.name}…`));
        setSources((list) => [source, ...(list ?? [])]);
      } catch (err) {
        failed.push(`${file.name}: ${messageOf(err)}`);
      }
    }
    setUploading('');
    setError(failed.join(' '));
  }

  return (
    <>
      <div className="heading">
        <h1>Library</h1>
        <button disabled={Boolean(uploading)} onClick={() => picker.current?.click()}>Upload PDF</button>
        <Link className="button primary" to="/notes/new">New note</Link>
        <input
          ref={picker}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          hidden
          onChange={(e) => {
            void upload([...(e.target.files ?? [])]);
            e.target.value = ''; // lets the same file be chosen again
          }}
        />
      </div>
      {uploading && <p role="status">{uploading}</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!sources && !error && <p>Loading…</p>}

      {sources && sources.length > 0 && (
        <SearchBox />
      )}
      {sources?.length === 0 && (
        <p className="empty">Your library is empty. Write a note, or upload a PDF of up to {MAX_PDF_MB} MB.</p>
      )}

      {sources && arrangement && (sources.length > 0 || arrangement.categories.length > 0) && (
        <Shelves sources={sources} arrangement={arrangement} reload={load} />
      )}
    </>
  );
}
