/**
 * The New-comic shape chooser (page shapes piece 15, plan v2 section 5).
 *
 * "What shape is your comic?" — three big cards, Tall picked to begin with,
 * moved with the arrow keys as well as a finger. It is one small piece of DOM
 * that "📚 My comics" and the "keep working on…?" question both drop in, so the
 * child meets the same cards wherever a comic is started, and no dialog has to
 * know a page size: every number on a card comes from PAGE_SIZES.
 *
 * Plain CSS and plain ES2020, Chromium 112 and Firefox 115: no nesting, no
 * toSorted, no innerHTML with anything that was typed.
 */
import { PAGE_SIZES, SHAPES } from '../../format/shapes.js';

/** How a child reads each shape's name. */
const SHAPE_LABELS = Object.freeze({ tall: 'Tall', wide: 'Wide', square: 'Square' });

/** One sentence under the cards, in the words of a 10-year-old. */
const TIP = 'Tall is a page like a book. Wide is like a film. Square is for one big picture.';

/** The class name of the style block, so it is only ever added once. */
const STYLE_ID = 'choose-shape-style';

/**
 * The chooser's own look, added to the page the first time a chooser is built.
 * Every card is at least 44 px tall with 18 px words (the app's rule for hands
 * small and large), and the little rectangle keeps the real proportions of the
 * shape.
 * @returns {void}
 */
function addStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
.choose-shape { margin: 0 0 12px; }
.choose-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.choose-title { margin: 0; font-size: 20px; }
.choose-tip { margin: 4px 0 10px; font-size: 18px; color: #4a4a58; }
.choose-cards { display: flex; flex-wrap: wrap; gap: 10px; }
.choose-card {
  box-sizing: border-box;
  flex: 1 1 120px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  min-height: 76px;
  padding: 8px 8px 10px;
  border: 3px solid #cfd2dc;
  border-radius: 12px;
  background: #f7f8fb;
  color: #1c1c22;
  font-family: inherit;
  font-size: 18px;
  cursor: pointer;
}
.choose-card:hover { border-color: #8d94a8; }
.choose-card.is-picked { border-color: #2f6fed; background: #eaf1ff; }
.choose-card-art {
  display: block;
  height: 26px;
  border: 2px solid #4a4a58;
  border-radius: 3px;
  background: #ffffff;
}
.choose-card-name { font-size: 18px; font-weight: 700; line-height: 1.2; }
.choose-card-size { font-size: 16px; color: #5a5f70; line-height: 1.2; }
.choose-cancel {
  box-sizing: border-box;
  min-width: 104px;
  height: 44px;
  padding: 0 16px;
  border: 0;
  border-radius: 10px;
  background: #e4e7ee;
  color: #1c1c22;
  font-family: inherit;
  font-size: 18px;
  font-weight: 600;
  cursor: pointer;
}
`;
  document.head.append(style);
}

/**
 * A small element; the text always goes through textContent.
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function el(tag, className, text) {
  const node = /** @type {HTMLElement} */ (document.createElement(tag));
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** One counter for the heading ids, so two choosers never share one. */
let nextId = 1;

/**
 * Build the chooser.
 *
 * `onCancel` is only passed by dialogs where cancelling is a thing the child
 * does on purpose ("📚 My comics"); the recovery question leaves it out because
 * its own buttons already answer.
 * @param {{ shape?: string, onCancel?: () => void }} [options]
 * @returns {{ element: HTMLElement, shape: () => string, reset: () => void }}
 */
export function createShapeChooser({ shape, onCancel } = {}) {
  addStyle();

  let picked = SHAPES.includes(shape) ? /** @type {string} */ (shape) : SHAPES[0];

  const root = el('div', 'choose-shape');
  const head = el('div', 'choose-head');
  const titleId = `choose-shape-title-${nextId++}`;
  const title = el('h3', 'choose-title', 'What shape is your comic?');
  title.id = titleId;
  head.append(title);
  if (typeof onCancel === 'function') {
    const cancel = el('button', 'choose-cancel', 'Cancel');
    cancel.setAttribute('type', 'button');
    cancel.addEventListener('click', () => onCancel());
    head.append(cancel);
  }

  const tip = el('p', 'choose-tip', TIP);
  const cards = el('div', 'choose-cards');
  cards.setAttribute('role', 'group');
  cards.setAttribute('aria-labelledby', titleId);

  /** @type {Map<string, HTMLElement>} */
  const cardOf = new Map();
  for (const name of SHAPES) {
    const size = PAGE_SIZES[name];
    const card = el('button', 'choose-card');
    card.setAttribute('type', 'button');
    card.setAttribute('data-shape', name);
    const art = el('span', 'choose-card-art');
    // The little rectangle keeps the shape's own proportions.
    art.style.aspectRatio = `${size.width} / ${size.height}`;
    card.append(
      art,
      el('span', 'choose-card-name', SHAPE_LABELS[name]),
      el('span', 'choose-card-size', `${size.width} × ${size.height}`),
    );
    card.addEventListener('click', () => pick(name));
    cards.append(card);
    cardOf.set(name, card);
  }

  /** Draw the choice, and say it out loud for a screen reader. */
  function paint() {
    for (const [name, card] of cardOf) {
      const isPicked = name === picked;
      card.classList.toggle('is-picked', isPicked);
      card.setAttribute('aria-pressed', isPicked ? 'true' : 'false');
    }
  }

  /**
   * Choose a shape, and move the focus with it when the child is using the
   * keyboard; a click has already put the focus there.
   * @param {string} name
   * @param {boolean} [focus]
   */
  function pick(name, focus = false) {
    if (!SHAPES.includes(name)) return;
    picked = name;
    paint();
    if (focus) cardOf.get(name)?.focus();
  }

  // The arrow keys move the choice, both ways round, so a child with no mouse
  // can answer the question. Home and End jump to the ends.
  cards.addEventListener('keydown', (event) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const at = SHAPES.indexOf(picked);
    if (event.key === 'Home') pick(SHAPES[0], true);
    else if (event.key === 'End') pick(SHAPES[SHAPES.length - 1], true);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') pick(SHAPES[(at + 1) % SHAPES.length], true);
    else pick(SHAPES[(at - 1 + SHAPES.length) % SHAPES.length], true);
  });

  root.append(head, tip, cards);
  paint();

  return {
    element: root,
    /** The shape the child picked. */
    shape: () => picked,
    /** Back to Tall, for the next time the dialog opens. */
    reset() {
      picked = SHAPES[0];
      paint();
    },
  };
}
