const SIGNS: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  times: '×', cdot: '·', div: '÷', pm: '±', mp: '∓', leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '~',
  infty: '∞', partial: '∂', nabla: '∇', int: '∫', sum: '∑', prod: '∏', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩',
  forall: '∀', exists: '∃', therefore: '∴', because: '∵', Rightarrow: '⇒', implies: '⇒', rightarrow: '→', to: '→', leftarrow: '←', Leftrightarrow: '⇔', iff: '⇔',
  dots: '…', ldots: '…', cdots: '…', vdots: '…', prime: "'", quad: ' ', qquad: ' ', degree: '°', circ: '°', angle: '∠', perp: '⊥', mid: '|', lVert: '‖', rVert: '‖', Vert: '‖',
  left: '', right: '', big: '', Big: '', bigg: '', Bigg: '', displaystyle: '', limits: '', nonumber: '', hline: '',
};
const ACCENTS: Record<string, string> = { bar: '\u0304', overline: '\u0304', hat: '\u0302', vec: '\u20d7', dot: '\u0307', tilde: '\u0303' };

/** Turns formulas written in LaTeX, which look like $\frac{a}{b}$, into text that reads and searches well: a/b. */
export function plainMath(text: string) {
  return text
    // Not when a number follows the last $, because then it is a price.
    .replace(/\$\$([^]*?)\$\$|\\\[([^]*?)\\\]|\\\(([^]*?)\\\)|\$([^$\n]+)\$(?!\d)/g, (_all, ...parts: (string | undefined)[]) => {
      const inside = parts.slice(0, 4).find((p) => p !== undefined) ?? '';
      return convert(inside).split('\n').map((line) => line.replace(/ {2,}/g, ' ').trim()).filter(Boolean).join('\n');
    })
    .replaceAll('$$', '');
}

function convert(source: string) {
  let at = 0;

  /** The next thing a command applies to: {a+b}, \alpha or a single character. */
  function argument(depth: number): string {
    while (source[at] === ' ') at++;
    if (source[at] === '{') {
      at++;
      return read('}', depth + 1);
    }
    if (source[at] === '\\') return command(depth + 1);
    return source[at++] ?? '';
  }

  function command(depth: number): string {
    at++; // the backslash
    const name = /^[a-zA-Z]+/.exec(source.slice(at, at + 40))?.[0];
    if (!name) {
      const sign = source[at++] ?? '';
      return sign === '\\' ? '\n' : /[,;:! ]/.test(sign) ? ' ' : sign === '|' ? '‖' : sign;
    }
    at += name.length;
    if (depth > 50) return name;
    if (/^[dt]?frac$/.test(name)) return `${group(argument(depth))}/${group(argument(depth))}`;
    if (name === 'sqrt') {
      let root = '';
      if (source[at] === '[') {
        at++;
        root = group(read(']', depth + 1));
      }
      return `${root}√${group(argument(depth))}`;
    }
    if (name === 'textcircled') return `(${argument(depth)})`;
    if (name === 'begin' || name === 'end') {
      argument(depth);
      return '\n';
    }
    if (/^(text|math|operatorname|underline|boxed|underbrace)/.test(name)) return argument(depth);
    if (ACCENTS[name]) return argument(depth) + ACCENTS[name];
    return SIGNS[name] ?? name; // \sin, \log and others are words already
  }

  function read(end: string, depth: number): string {
    let text = '';
    while (at < source.length && source[at] !== end) {
      const char = source[at];
      if (char === '\\') text += command(depth);
      else if (char === '{') {
        at++;
        text += depth > 50 ? '' : read('}', depth + 1);
      } else if (char === '^' || char === '_') {
        at++;
        const small = argument(depth).trim();
        text += /^['°]+$/.test(small) ? small : `${char}${group(small)}`;
      } else if (char === '&') {
        at++;
        text += ' ';
      } else {
        at++;
        text += char;
      }
    }
    at++; // the end
    return text;
  }

  let text = '';
  while (at < source.length) text += read('', 0);
  return text;
}

/** In brackets, unless it is a single number, word or already in brackets. */
export function group(text: string) {
  text = text.trim();
  return /^[\p{L}\p{M}\p{N}.]*$/u.test(text) || isBracketed(text) ? text : `(${text})`;
}

/** Whether the first bracket closes at the very end, unlike in (a)(b). */
function isBracketed(text: string) {
  let open = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') open++;
    else if (text[i] === ')') open--;
    if (open === 0) return i > 0 && i === text.length - 1;
  }
  return false;
}
