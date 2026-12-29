/** The drawing behind the home and login pages: a desk by the window. Its colours follow the theme. */
export function Desk() {
  return (
    <svg className="desk" viewBox="0 0 1200 560" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--sky-top)" />
          <stop offset="1" stopColor="var(--sky-low)" />
        </linearGradient>
        <clipPath id="pane"><rect x="912" y="78" width="216" height="262" rx="6" /></clipPath>
      </defs>

      <g clipPath="url(#pane)">
        <rect x="912" y="78" width="216" height="262" fill="url(#sky)" />
        <g className="at-night">
          <path d="M1078 118 a26 26 0 1 0 18 44 a22 22 0 1 1 -18 -44Z" fill="#fff3cf" />
          {[[940, 112], [982, 150], [1010, 104], [952, 206], [1036, 214], [1104, 230], [986, 246]].map(([x, y], i) => (
            <circle key={x} className="star" cx={x} cy={y} r={i % 2 ? 1.8 : 2.6} style={{ animationDelay: `${i * -0.7}s` }} />
          ))}
        </g>
        <g className="at-day">
          <circle cx="1080" cy="136" r="25" fill="#ffd45e" />
          <path className="cloud" d="M934 176 h76 a15 15 0 0 0 0 -30 a24 24 0 0 0 -44 -7 a19 19 0 0 0 -32 37Z" />
          <path className="cloud slow" d="M1030 236 h62 a12 12 0 0 0 0 -24 a20 20 0 0 0 -36 -5 a15 15 0 0 0 -26 29Z" />
        </g>
        <path d="M912 312 q54 -46 108 -14 t108 -18 V340 H912Z" fill="var(--hill)" />
      </g>
      <g fill="none" stroke="var(--frame)" strokeWidth="11">
        <rect x="912" y="78" width="216" height="262" rx="6" />
        <path d="M1020 78 V340 M912 208 H1128" strokeWidth="6" />
      </g>
      <rect x="896" y="342" width="248" height="13" rx="4" fill="var(--frame)" />

      {/* Plant */}
      <g className="plant">
        <path d="M1086 432 C1080 388 1052 380 1046 356 C1074 360 1088 384 1090 412 C1092 376 1108 354 1132 350 C1130 384 1104 392 1096 432Z" fill="var(--leaf)" />
        <path d="M1088 430 C1088 396 1078 366 1092 336 C1106 364 1098 398 1096 430Z" fill="var(--leaf-2)" />
      </g>
      <path d="M1062 428 H1120 L1112 480 H1070Z" fill="#d8694a" />

      {/* Books */}
      <g>
        <rect x="838" y="454" width="196" height="26" rx="4" fill="#2f6db5" />
        <rect x="852" y="428" width="170" height="26" rx="4" fill="#e2a43b" />
        <rect x="844" y="404" width="184" height="24" rx="4" fill="#2f8f6b" />
        <path d="M856 467 h30 M870 441 h22 M862 416 h34" stroke="#fff" strokeOpacity=".65" strokeWidth="4" strokeLinecap="round" />
        <path d="M1012 454 v26 M1002 428 v26 M1008 404 v24" stroke="#000" strokeOpacity=".18" strokeWidth="6" />
      </g>

      {/* Open notebook */}
      <g>
        <path d="M602 478 L640 440 Q690 428 716 444 Q744 428 794 440 L826 478 Q756 466 716 480 Q672 466 602 478Z" fill="var(--paper)" />
        <path d="M716 444 V480" stroke="var(--rule)" strokeWidth="2" />
        <path d="M650 450 q32 -6 52 2 M641 459 q34 -6 60 2 M632 468 q38 -6 70 2 M732 452 q28 -8 52 -1 M732 461 q34 -8 62 -1" stroke="var(--rule)" strokeWidth="2.5" fill="none" strokeLinecap="round" />
        <path d="M770 426 L822 458 L817 466 L765 434Z" fill="#e2a43b" />
        <path d="M822 458 L831 469 L817 466Z" fill="#e9cfa4" />
      </g>

      {/* Mug */}
      <g fill="none" stroke="var(--steam)" strokeWidth="4" strokeLinecap="round">
        <path className="steam" d="M532 418 q-9 -13 0 -26 t0 -26" />
        <path className="steam late" d="M552 418 q-9 -13 0 -26 t0 -26" />
      </g>
      <path d="M512 428 H574 V464 Q574 480 558 480 H528 Q512 480 512 464Z" fill="#d8694a" />
      <path d="M574 438 q20 0 20 16 t-22 14" fill="none" stroke="#d8694a" strokeWidth="7" />

      <rect x="0" y="480" width="1200" height="80" fill="var(--wood)" />
      <rect x="0" y="480" width="1200" height="8" fill="var(--wood-edge)" />
    </svg>
  );
}
