import { useEffect, useRef, useState } from 'react';
import { api, messageOf } from './api.ts';

export const COLORS = ['yellow', 'pink', 'blue', 'green', 'purple'] as const;
export type Color = (typeof COLORS)[number];

export interface Sticky {
  id: string;
  page: number;
  /** Shares of the page's width and height, so a note keeps its place at every zoom level. */
  x: number;
  y: number;
  color: Color;
  body: string;
}

/** The sticky notes of one PDF. Changes show at once and are saved shortly after. */
export function useStickies(sourceId: string) {
  const url = `/sources/${sourceId}/stickies`;
  const [stickies, setStickies] = useState<Sticky[]>([]);
  const [error, setError] = useState('');
  const [unsaved, setUnsaved] = useState(false);
  const latest = useRef(new Map<string, Sticky>());
  const waiting = useRef(new Set<string>());
  const saving = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const show = () => {
    setStickies([...latest.current.values()].sort((a, b) => a.page - b.page || a.y - b.y));
    setUnsaved(waiting.current.size + saving.current.size > 0);
  };

  /** One save at a time per note, so an older text can never overwrite a newer one. */
  async function save(id: string) {
    if (saving.current.has(id)) return;
    saving.current.add(id);
    while (waiting.current.has(id)) {
      const sticky = latest.current.get(id);
      waiting.current.delete(id);
      if (!sticky) break;
      const { x, y, color, body } = sticky;
      try {
        await api('PUT', `${url}/${id}`, { x, y, color, body });
        setError('');
      } catch (err) {
        if (latest.current.has(id)) waiting.current.add(id); // goes along with the next change
        setError(`A sticky note is not saved yet. ${messageOf(err)}`);
        break;
      }
    }
    saving.current.delete(id);
    show();
  }
  const saveAll = () => { for (const id of [...waiting.current]) void save(id); };

  useEffect(() => {
    api<{ stickies: Sticky[] }>('GET', url)
      .then((r) => { for (const s of r.stickies) if (!latest.current.has(s.id)) latest.current.set(s.id, s); show(); })
      .catch((err) => setError(messageOf(err)));
    return () => { clearTimeout(timer.current); saveAll(); };
  }, []);

  // The browser asks before closing the tab with unsaved text.
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { saveAll(); e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  return {
    stickies,
    error,
    unsaved,
    async add(sticky: Omit<Sticky, 'id'>) {
      try {
        const made = await api<{ sticky: Sticky }>('POST', url, sticky);
        latest.current.set(made.sticky.id, made.sticky);
        setError('');
        show();
        return made.sticky;
      } catch (err) {
        setError(messageOf(err));
      }
    },
    change(id: string, part: Partial<Pick<Sticky, 'x' | 'y' | 'color' | 'body'>>) {
      const old = latest.current.get(id);
      if (!old) return;
      latest.current.set(id, { ...old, ...part });
      waiting.current.add(id);
      show();
      clearTimeout(timer.current);
      timer.current = setTimeout(saveAll, 500);
    },
    async remove(id: string) {
      const old = latest.current.get(id);
      if (!old) return;
      latest.current.delete(id);
      waiting.current.delete(id);
      show();
      try {
        await api('DELETE', `${url}/${id}`);
      } catch (err) {
        latest.current.set(id, old);
        show();
        setError(messageOf(err));
      }
    },
  };
}
