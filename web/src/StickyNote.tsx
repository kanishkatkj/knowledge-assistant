import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { COLORS, type Color, type Sticky } from './stickies.ts';

interface Props {
  sticky: Sticky;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onChange: (part: Partial<Sticky>) => void;
  onDelete: () => void;
}

const inside = (n: number) => Math.min(1, Math.max(0, n));

/** One note on a page: a small square, or the whole note when open. Both can be dragged. */
export function StickyNote({ sticky, open, onOpen, onClose, onChange, onDelete }: Props) {
  const drag = useRef<{ dx: number; dy: number; startX: number; startY: number; moved: boolean }>(undefined);
  const note = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const [sure, setSure] = useState(false);

  useEffect(() => {
    setSure(false);
    if (open) text.current?.focus({ preventScroll: true });
  }, [open]);

  const handle = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      const box = note.current!.getBoundingClientRect();
      drag.current = { dx: e.clientX - box.left, dy: e.clientY - box.top, startX: e.clientX, startY: e.clientY, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current;
      if (!d) return;
      // A hand is never perfectly still during a click.
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 5) return;
      d.moved = true;
      const page = note.current!.parentElement!.getBoundingClientRect();
      onChange({ x: inside((e.clientX - d.dx - page.left) / page.width), y: inside((e.clientY - d.dy - page.top) / page.height) });
    },
    onPointerUp() { setTimeout(() => { drag.current = undefined; }); }, // after the click event that follows
    onPointerCancel() { drag.current = undefined; },
  };

  function moveByKey(e: KeyboardEvent) {
    const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
    if (!step) return;
    e.preventDefault();
    onChange({ x: inside(sticky.x + step[0]), y: inside(sticky.y + step[1]) });
  }

  const size = open ? 'var(--sticky)' : '32px';
  return (
    <div
      ref={note}
      className={`sticky ${sticky.color}${open ? ' open' : ''}`}
      // Stays on the page, also at the right and bottom edge.
      style={{ left: `max(0px, min(${sticky.x * 100}%, 100% - ${size}))`, top: `max(0px, min(${sticky.y * 100}%, 100% - ${size}))` }}
      onKeyDown={(e) => { if (e.key === 'Escape' && open) onClose(); }}
    >
      {!open && (
        <button
          type="button"
          className="mini"
          title={sticky.body || 'Empty note'}
          aria-label={`Sticky note on page ${sticky.page}: ${sticky.body || 'empty'}. Arrow keys move it.`}
          {...handle}
          onClick={() => { if (!drag.current?.moved) onOpen(); }}
          onKeyDown={moveByKey}
        />
      )}
      {open && (
        <>
          <div className="grip" {...handle}>
            <Swatches value={sticky.color} onChange={(color) => onChange({ color })} />
            <button type="button" aria-label="Close note" onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>×</button>
          </div>
          <textarea
            ref={text}
            aria-label={`Sticky note on page ${sticky.page}`}
            placeholder="Write a note for later"
            maxLength={2000}
            value={sticky.body}
            onChange={(e) => onChange({ body: e.target.value })}
          />
          <button type="button" className="remove" onClick={() => (sure || !sticky.body ? onDelete() : setSure(true))} onBlur={() => setSure(false)}>
            {sure ? 'Click again to delete' : 'Delete'}
          </button>
        </>
      )}
    </div>
  );
}

export function Swatches({ value, onChange }: { value: Color; onChange: (color: Color) => void }) {
  return (
    <div className="swatches" role="group" aria-label="Colour" onPointerDown={(e) => e.stopPropagation()}>
      {COLORS.map((c) => (
        <button key={c} type="button" className={c} aria-label={c} aria-pressed={c === value} title={c} onClick={() => onChange(c)} />
      ))}
    </div>
  );
}
