import { useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark';

// index.html sets the first theme before anything is drawn, so the page never flashes in the wrong one.
const root = document.documentElement;
const listeners = new Set<() => void>();
const current = (): Theme => (root.dataset.theme === 'dark' ? 'dark' : 'light');

export const useTheme = () =>
  useSyncExternalStore((changed) => { listeners.add(changed); return () => listeners.delete(changed); }, current);

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Switches the theme. The new one spreads over the page from the given point, like light from a lamp. */
export function switchTheme(x: number, y: number) {
  const apply = () => {
    const next = current() === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* private windows may not allow saving */ }
    listeners.forEach((changed) => changed());
  };
  if (!document.startViewTransition || calm()) return apply();
  const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(apply).ready.then(
    () => root.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] },
      { duration: 700, easing: 'cubic-bezier(.4, 0, .2, 1)', pseudoElement: '::view-transition-new(root)' },
    ),
    () => {}, // the browser may skip the animation, and the theme has changed anyway
  );
}
