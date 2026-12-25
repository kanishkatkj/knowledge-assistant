import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, messageOf, type Source } from './api.ts';

const MAX_PDF_MB = 25;
const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function Library() {
  const [sources, setSources] = useState<Source[]>();
  const [filter, setFilter] = useState('');
  const [uploading, setUploading] = useState('');
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ sources: Source[] }>('GET', '/sources')
      .then((r) => setSources(r.sources))
      .catch((err) => setError(messageOf(err)));
  }, []);

  async function upload(files: File[]) {
    setError('');
    const failed: string[] = [];
    for (const file of files) {
      if (file.size > MAX_PDF_MB * 1024 * 1024) {
        failed.push(`${file.name}: over ${MAX_PDF_MB} MB.`);
        continue;
      }
      setUploading(file.name);
      const form = new FormData();
      form.append('file', file);
      try {
        const { source } = await api<{ source: Source }>('POST', '/sources/pdfs', form);
        setSources((list) => [source, ...(list ?? [])]);
      } catch (err) {
        failed.push(`${file.name}: ${messageOf(err)}`);
      }
    }
    setUploading('');
    setError(failed.join(' '));
  }

  const query = filter.trim().toLowerCase();
  const shown = sources?.filter((s) => s.title.toLowerCase().includes(query));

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
      {uploading && <p role="status">Uploading {uploading}…</p>}
      {error && <p className="error" role="alert">{error}</p>}
      {!sources && !error && <p>Loading…</p>}

      {sources && sources.length > 0 && (
        <input
          type="search"
          aria-label="Filter by title"
          placeholder="Filter by title"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      {sources?.length === 0 && (
        <p className="empty">Your library is empty. Write a note, or upload a PDF of up to {MAX_PDF_MB} MB.</p>
      )}
      {sources && sources.length > 0 && shown?.length === 0 && <p className="empty">No titles match “{filter}”.</p>}

      <ul className="sources">
        {shown?.map((s) => (
          <li key={s.id}>
            <Link to={`/sources/${s.id}`}>
              <span className={`kind ${s.type}`}>{s.type === 'pdf' ? 'PDF' : 'Note'}</span>
              <span className="title">{s.title}</span>
              <span className="preview">{s.preview}</span>
              <span className="meta">
                {formatDate(s.added_at)}
                {s.file_size !== null && ` · ${formatSize(s.file_size)}`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
