/**
 * The "🌟 Fancy title" panel: four big look tiles, five colour sets, a three
 * step curve control, a "Make it pop" switch and (page 1 only) a button that
 * makes a cover title. Plain buttons with the existing caption style classes.
 */
import { FANCY_LOOKS, FANCY_COLOURS, defaultFancy } from './looks.js';

/** The three curve steps, in words (no numbers for a child). */
const CURVE_LABELS = ['Flat', 'Arch', 'Big arch'];
/** Spoken names of the colour sets. */
const COLOUR_NAMES = {
  red: 'Red', blue: 'Blue', green: 'Green', purple: 'Purple', gold: 'Gold',
};

/**
 * The fancy settings of an object, or the first look's defaults when it has
 * none yet.
 * @param {object} object
 * @returns {{look: string, colours: string, curve: number, pop: boolean}}
 */
function fancyOf(object) {
  if (object && object.fancy && typeof object.fancy === 'object') return object.fancy;
  return defaultFancy(FANCY_LOOKS[0].id);
}

/**
 * Show the fancy title controls inside `container`.
 * `onCover` is only passed on page 1; without it there is no cover button.
 * Each tap calls onChange once with the changed part only: `{ fancy }` with
 * the whole new fancy object, so one tap is one undo step.
 * @param {HTMLElement} container
 * @param {{ object: object, onChange: (patch: object) => void, onCover?: () => void }} opts
 * @returns {{ update: (object: object) => void, destroy: () => void }}
 */
export function mountFancyPanel(container, { object, onChange, onCover }) {
  let current = object;
  const root = document.createElement('div');
  root.className = 'captions-style-grid';
  /** @type {Array<{ el: HTMLElement, on: (fancy: object) => boolean }>} */
  const marks = [];

  const group = (label, wide) => {
    const cell = document.createElement('div');
    cell.className = wide ? 'captions-style-group captions-style-wide' : 'captions-style-group';
    const name = document.createElement('div');
    name.className = 'captions-style-label';
    name.textContent = label;
    const row = document.createElement('div');
    row.className = 'captions-style-row';
    cell.append(name, row);
    root.append(cell);
    return row;
  };

  const change = (part) => {
    // A plain caption has no fancy yet: its first look pick starts from that
    // look's own colours and curve, not from Hero's.
    const plain = !(current && current.fancy && typeof current.fancy === 'object');
    const base = plain && part.look ? defaultFancy(part.look) : fancyOf(current);
    const next = { ...base, ...part };
    onChange({ fancy: next });
  };

  const button = (row, text, aria, part, on) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-style-btn';
    b.textContent = text;
    b.setAttribute('aria-label', aria);
    b.title = aria;
    b.addEventListener('click', () => change(typeof part === 'function' ? part() : part));
    row.append(b);
    marks.push({ el: b, on });
    return b;
  };

  const looks = group('Look', true);
  for (const look of FANCY_LOOKS) {
    button(looks, `${look.emoji} ${look.label}`, look.label, { look: look.id }, (f) => f.look === look.id);
  }

  const colours = group('Colours', true);
  for (const id of Object.keys(FANCY_COLOURS)) {
    const set = FANCY_COLOURS[id];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-style-swatch';
    b.style.background = set.face;
    b.setAttribute('aria-label', COLOUR_NAMES[id] || id);
    b.title = COLOUR_NAMES[id] || id;
    b.addEventListener('click', () => change({ colours: id }));
    colours.append(b);
    marks.push({ el: b, on: (f) => f.colours === id });
  }

  const curves = group('Curve', true);
  CURVE_LABELS.forEach((label, step) => {
    button(curves, label, label, { curve: step }, (f) => f.curve === step);
  });

  const pop = group('Pop', true);
  const popBtn = button(pop, '💥 Make it pop', 'Make it pop', () => ({ pop: !fancyOf(current).pop }), (f) => f.pop === true);

  if (typeof onCover === 'function') {
    const cover = group('Cover', true);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'captions-style-btn';
    b.textContent = '📖 Make my cover title';
    b.setAttribute('aria-label', 'Make my cover title');
    b.title = 'Make my cover title';
    b.addEventListener('click', () => onCover());
    cover.append(b);
  }

  const refresh = () => {
    const fancy = fancyOf(current);
    for (const mark of marks) mark.el.setAttribute('aria-pressed', String(mark.on(fancy)));
  };

  container.append(root);
  refresh();
  void popBtn;

  return {
    update(next) {
      current = next;
      refresh();
    },
    destroy() {
      root.remove();
      marks.length = 0;
    },
  };
}
