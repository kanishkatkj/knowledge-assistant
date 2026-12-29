import { useRef, useState } from 'react';
import { calm, switchTheme, useTheme } from './theme.ts';

/** The theme switch: a hanging lamp with a string to pull. */
export function Lamp({ big = false }: { big?: boolean }) {
  const theme = useTheme();
  const [pulled, setPulled] = useState(false);
  const button = useRef<HTMLButtonElement>(null);

  function pull() {
    if (pulled) return;
    const flip = () => {
      const bulb = button.current?.querySelector('.bulb')?.getBoundingClientRect();
      switchTheme(bulb ? bulb.x + bulb.width / 2 : innerWidth, bulb ? bulb.y + bulb.height / 2 : 0);
    };
    if (calm()) return flip();
    setPulled(true);
    setTimeout(flip, 190); // when the string is at its lowest
    setTimeout(() => setPulled(false), 900);
  }

  return (
    <button
      ref={button}
      type="button"
      role="switch"
      aria-checked={theme === 'light'}
      aria-label="Lamp (light theme)"
      title={theme === 'light' ? 'Dim the lamp' : 'Turn the lamp up'}
      className={`lamp${big ? ' big' : ''}${pulled ? ' pulled' : ''}`}
      onClick={pull}
    >
      <svg viewBox="0 0 120 170" aria-hidden="true">
        <defs>
          <linearGradient id="beam" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--glow)" stopOpacity=".75" />
            <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="halo">
            <stop offset="0" stopColor="var(--glow)" stopOpacity=".9" />
            <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g className="swing">
          {big && <path className="beam" d="M22 98 L-190 560 L310 560 L98 98 Z" fill="url(#beam)" />}
          <circle className="halo" cx="60" cy="100" r="58" fill="url(#halo)" />
          <path className="cord" d="M60 -900 V40" />
          <g className="string">
            <path d="M80 60 V140" />
            <circle cx="80" cy="146" r="7" />
          </g>
          <circle className="bulb" cx="60" cy="98" r="14" />
          <path className="shade" d="M14 98 C16 62 38 44 60 44 C82 44 104 62 106 98 Z" />
          <path className="shine" d="M27 88 C30 70 40 59 52 55" />
          <rect className="cap" x="50" y="34" width="20" height="13" rx="4" />
        </g>
      </svg>
    </button>
  );
}
