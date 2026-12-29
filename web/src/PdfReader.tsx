// The viewer looks for this library in a global variable, so it has to be loaded first.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/legacy/web/pdf_viewer.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import 'pdfjs-dist/legacy/web/pdf_viewer.css';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { StickyNote, Swatches } from './StickyNote.tsx';
import { COLORS, useStickies, type Color, type Sticky } from './stickies.ts';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const savedColor = (): Color => {
  try { return COLORS.find((c) => c === localStorage.getItem('sticky-color')) ?? 'yellow'; } catch { return 'yellow'; }
};

/** Shows a PDF with sticky notes on its pages. */
export default function PdfReader({ sourceId, startPage }: { sourceId: string; startPage: number }) {
  const container = useRef<HTMLDivElement>(null);
  const viewer = useRef<PDFViewer>(undefined);
  const bus = useRef<EventBus>(undefined);
  // The notes of a page are drawn into a layer of their own, which is put back whenever the viewer redraws the page.
  const [layers] = useState(() => new Map<number, HTMLDivElement>());
  const [pages, setPages] = useState(0); // 0 while loading
  const [page, setPage] = useState(startPage);
  const [typedPage, setTypedPage] = useState<string>();
  const [problem, setProblem] = useState('');
  const [openId, setOpenId] = useState<string>();
  const [color, setColor] = useState(savedColor);
  const [only, setOnly] = useState<Color>();
  const [found, setFound] = useState('');
  const { stickies, error, unsaved, add, change, remove } = useStickies(sourceId);

  useEffect(() => {
    const eventBus = new EventBus();
    const linkService = new PDFLinkService({ eventBus, externalLinkTarget: 2, externalLinkRel: 'noopener noreferrer nofollow' });
    const findController = new PDFFindController({ eventBus, linkService });
    const view = new PDFViewer({ container: container.current!, eventBus, linkService, findController });
    linkService.setViewer(view);
    viewer.current = view;
    bus.current = eventBus;

    const placeLayer = ({ pageNumber }: { pageNumber: number }) => {
      const layer = layers.get(pageNumber);
      const div = view.getPageView(pageNumber - 1)?.div;
      if (layer && div && layer.parentElement !== div) div.append(layer);
    };
    eventBus.on('pagesinit', () => {
      view.currentScaleValue = 'page-width';
      setPages(view.pagesCount);
      if (startPage > 1) view.currentPageNumber = Math.min(startPage, view.pagesCount);
    });
    eventBus.on('pagechanging', (e: { pageNumber: number }) => setPage(e.pageNumber));
    eventBus.on('pagerender', placeLayer);
    eventBus.on('pagerendered', placeLayer);
    const count = ({ matchesCount: m }: { matchesCount?: { current: number; total: number } }) => m && setFound(m.total ? `${m.current} of ${m.total}` : 'Not found');
    eventBus.on('updatefindmatchescount', count);
    eventBus.on('updatefindcontrolstate', count);

    // Loads only the parts of the file that are looked at, so a 500 MB book opens quickly.
    const task = pdfjs.getDocument({
      url: `/api/sources/${sourceId}/file`,
      disableAutoFetch: true, disableStream: true, rangeChunkSize: 256 * 1024,
      cMapUrl: '/pdfjs/cmaps/', standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
    });
    let left = false;
    task.promise.then(
      (pdf) => {
        if (left) return;
        view.setDocument(pdf);
        linkService.setDocument(pdf);
      },
      (err) => {
        if (left) return;
        setProblem(err?.name === 'PasswordException' ? 'This PDF is locked with a password.' : "This PDF can't be shown here.");
      },
    );
    const resize = new ResizeObserver(() => { if (view.currentScaleValue === 'page-width') view.currentScaleValue = 'page-width'; });
    resize.observe(container.current!);
    return () => {
      left = true;
      resize.disconnect();
      view.setDocument(null as never);
      void task.destroy();
    };
  }, []);

  /** The layer for a page's notes, made the first time a page has one. */
  function layerOf(number: number) {
    let layer = layers.get(number);
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'stickies';
      layers.set(number, layer);
      viewer.current?.getPageView(number - 1)?.div.append(layer);
    }
    return layer;
  }

  /** A new note goes next to the selected text, or else to the part of the page that is on screen. */
  function newPlace() {
    const box = container.current!.getBoundingClientRect();
    const selection = getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed && container.current!.contains(selection.anchorNode) ? selection.getRangeAt(0) : undefined;
    const start = range?.startContainer.parentElement?.closest<HTMLElement>('.page');
    const element = start ?? viewer.current!.getPageView(page - 1).div as HTMLElement;
    const sheet = element.getBoundingClientRect();
    const left = start && range ? range.getBoundingClientRect().right + 8 : sheet.left + sheet.width * 0.6;
    const top = start && range ? range.getBoundingClientRect().top : Math.max(box.top, sheet.top) + 40;
    const share = (n: number) => Math.min(0.95, Math.max(0, n));
    return { page: Number(element.dataset.pageNumber), x: share((left - sheet.left) / sheet.width), y: share((top - sheet.top) / sheet.height) };
  }

  async function addNote() {
    const made = await add({ ...newPlace(), color, body: '' });
    if (made) {
      close();
      setOpenId(made.id);
    }
  }

  /** An empty note is of no use, so closing it removes it. */
  function close() {
    const open = stickies.find((s) => s.id === openId);
    if (open && !open.body.trim()) void remove(open.id);
    setOpenId(undefined);
  }

  function open(id: string) {
    if (id === openId) return;
    close();
    setOpenId(id);
  }

  function goTo(sticky: Sticky) {
    const sheet = viewer.current?.getPageView(sticky.page - 1)?.div as HTMLElement | undefined;
    if (sheet) container.current!.scrollTo({ top: sheet.offsetTop + sheet.offsetHeight * sticky.y - 80 });
    open(sticky.id);
  }

  function choose(next: Color) {
    setColor(next);
    try { localStorage.setItem('sticky-color', next); } catch { /* private windows may not allow saving */ }
  }

  function find(text: string, again: boolean) {
    if (!text.trim()) setFound('');
    bus.current?.dispatch('find', { source: null, type: again ? 'again' : '', query: text, highlightAll: true, caseSensitive: false, entireWord: false, findPrevious: false, matchDiacritics: false });
  }

  const zoom = (by: number) => { const v = viewer.current!; v.currentScale = Math.min(5, Math.max(0.25, v.currentScale * by)); };
  const used = COLORS.filter((c) => stickies.some((s) => s.color === c));
  const listed = stickies.filter((s) => !only || !used.includes(only) || s.color === only);

  if (problem) {
    return <p className="empty">{problem} <a href={`/api/sources/${sourceId}/file`} target="_blank" rel="noreferrer">Open it in a new tab</a> instead.</p>;
  }
  return (
    <div className="reader">
      <div className="reader-main">
        <div className="reader-bar">
          <form onSubmit={(e) => { e.preventDefault(); if (typedPage) viewer.current!.currentPageNumber = Math.min(pages, Math.max(1, Number(typedPage))); setTypedPage(undefined); }}>
            <label>Page <input inputMode="numeric" disabled={!pages} value={typedPage ?? page} onFocus={(e) => e.target.select()}
              onChange={(e) => setTypedPage(e.target.value.replace(/\D/g, ''))} onBlur={() => setTypedPage(undefined)} /></label>
            <span className="muted">of {pages || '…'}</span>
          </form>
          <span className="zoom">
            <button type="button" disabled={!pages} aria-label="Zoom out" onClick={() => zoom(1 / 1.2)}>−</button>
            <button type="button" disabled={!pages} aria-label="Zoom in" onClick={() => zoom(1.2)}>+</button>
          </span>
          <form className="find" role="search" onSubmit={(e) => { e.preventDefault(); find(new FormData(e.currentTarget).get('find') as string, true); }}>
            <input name="find" type="search" disabled={!pages} aria-label="Find in this PDF" placeholder="Find in this PDF" onChange={(e) => find(e.target.value, false)} />
            <span className="muted" role="status">{found}</span>
          </form>
        </div>
        <div className="reader-frame">
          <div ref={container} className="reader-scroll" tabIndex={0} aria-label="PDF pages"><div className="pdfViewer" /></div>
          {!pages && <p className="reader-wait" role="status">Opening the PDF…</p>}
        </div>
      </div>

      <aside className="notes-panel" aria-label="Sticky notes">
        <div className="add-note">
          <Swatches value={color} onChange={choose} />
          <button type="button" className="primary" disabled={!pages} onClick={addNote}>Add sticky note</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        {stickies.length === 0 && !error && (
          <p className="muted">Notes stick to the page you're on. Select some text first to put one right beside it.</p>
        )}
        {used.length > 1 && (
          <div className="only" role="group" aria-label="Show one colour">
            <button type="button" aria-pressed={!only || !used.includes(only)} onClick={() => setOnly(undefined)}>All</button>
            {used.map((c) => <button key={c} type="button" className={c} aria-label={`Only ${c}`} title={`Only ${c}`} aria-pressed={only === c} onClick={() => setOnly(c)} />)}
          </div>
        )}
        <ul>
          {listed.map((s) => (
            <li key={s.id}>
              <button type="button" className={`listed ${s.color}`} disabled={!pages} aria-current={s.id === openId} onClick={() => goTo(s)}>
                <small>Page {s.page}</small>
                {s.body || 'Empty note'}
              </button>
            </li>
          ))}
        </ul>
        <small role="status">{unsaved ? 'Saving…' : stickies.length > 0 ? 'Saved' : ''}</small>
      </aside>

      {pages > 0 && stickies.filter((s) => s.page <= pages).map((s) => createPortal(
        <StickyNote sticky={s} open={s.id === openId} onOpen={() => open(s.id)} onClose={close} onChange={(part) => change(s.id, part)}
          onDelete={() => { setOpenId(undefined); void remove(s.id); }} />,
        layerOf(s.page), s.id,
      ))}
    </div>
  );
}
