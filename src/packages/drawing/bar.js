/**
 * The drawing bar (wave piece 19): the row of drawing tools and the row of
 * colours a child picks from while drawing.
 *
 * The bar is plain DOM, built from the `doc` it is given, so it can be tested
 * in JSDOM (test/packages/drawing-bar.test.js) and so the editor can mount it
 * anywhere. It holds NO drawing state that matters: it shows what `state`
 * says, and every tap is reported back as one small patch through `onChange`.
 * The app decides what a patch means (which tool the canvas now uses), so a
 * tool change never touches the comic and never costs a byte or an undo step.
 *
 * Labels are one emoji plus plain words, every button is at least 44 px tall
 * with 18 px text (plan section 3), and nothing here ever uses innerHTML: text
 * comes in through textContent only.
 *
 * The shapes still draw through the shared stroke commands of
 * src/packages/drawing/index.js; this file only offers the buttons.
 */
import { MAX_SAVED, PALETTE, cleanHex, savedColours } from './colours.js';

/**
 * The tools in row 1, in the order a child sees them. Ids match the drawing
 * package's tool ids (`rect` and `ellipse` are its names for box and circle),
 * and the shape ids match drawing/shapes.js, so wiring the app up later needs
 * no translation table.
 * @type {{ id: string, label: string, title: string }[]}
 */
const TOOLS = [
  { id: 'pencil', label: '✏️ Pencil', title: 'Pencil: draw a thin line' },
  { id: 'brush', label: '🖌️ Brush', title: 'Brush: draw a thick line' },
  { id: 'line', label: '📏 Line', title: 'Line: draw one straight line' },
  { id: 'rect', label: '⬜ Box', title: 'Box: drag out a rectangle' },
  { id: 'ellipse', label: '⚪ Circle', title: 'Circle: drag out a circle' },
  { id: 'eraser', label: '🧽 Eraser', title: 'Eraser: rub lines out' },
];

/**
 * The shapes behind "🔷 Shapes ▾". They are ordinary strokes once drawn, so
 * they cost no extra bytes and print exactly like a pencil line.
 * @type {{ id: string, label: string, title: string }[]}
 */
const SHAPES = [
  { id: 'star', label: '⭐ Star', title: 'Star: drag out a star' },
  { id: 'heart', label: '❤️ Heart', title: 'Heart: drag out a heart' },
  { id: 'arrow', label: '➡️ Arrow', title: 'Arrow: drag out an arrow' },
  { id: 'triangle', label: '🔺 Triangle', title: 'Triangle: drag out a triangle' },
  { id: 'polygon', label: '⬡ Polygon', title: 'Polygon: drag out a shape with many sides' },
  { id: 'speedlines', label: '💨 Speed lines', title: 'Speed lines: drag out a whoosh' },
];

/** Two more tools that work on what is already drawn. */
const OTHERS = [
  { id: 'fill', label: '🪣 Fill', title: 'Fill: tap inside a closed shape to colour it in' },
  { id: 'pick', label: '💧 Pick', title: 'Pick: tap a colour to use it again' },
];

/** Eraser sizes: the width, a one-letter label, and a sentence. */
const ERASER_SIZES = [
  { size: 12, label: 'S', title: 'Small eraser' },
  { size: 24, label: 'M', title: 'Medium eraser' },
  { size: 48, label: 'L', title: 'Large eraser' },
];

/**
 * Pencil and brush sizes, worked out as a share of the tool's own width:
 * S is half, M is the tool exactly as it draws today, L is twice. Keeping M
 * at 1 is the promise that a drawing made before these buttons existed looks
 * the same after them.
 * @type {{ key: string, label: string, scale: number, title: string }[]}
 */
export const PEN_SIZES = [
  { key: 'S', label: 'S', scale: 0.5, title: 'Thin line' },
  { key: 'M', label: 'M', scale: 1, title: 'Normal line' },
  { key: 'L', label: 'L', scale: 2, title: 'Thick line' },
];

/** The tools that have S/M/L sizes of their own. */
const SIZED_TOOLS = ['pencil', 'brush'];

/** Sides a polygon can have (the same three shapes.js offers). */
const POLYGON_SIDES = [5, 6, 8];

/** The default tool, size and side count. */
const DEFAULT_TOOL = 'pencil';
const DEFAULT_ERASER_SIZE = 24;
const DEFAULT_PEN_SIZE = 'M';
const DEFAULT_SIDES = 6;

/**
 * The bar's own styles. Every button carries `.draw-btn`, which is where the
 * 44 px height and the 18 px text live, so no button can miss them. The bar
 * sits along the bottom so the page keeps the middle of a 1366x768 screen.
 */
export const DRAWING_BAR_CSS = `
.draw-bar {
  position: fixed;
  left: 10px;
  right: 10px;
  bottom: 10px;
  z-index: 50;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 10px;
  background: #ffffff;
  border: 3px solid #222222;
  border-radius: 18px;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.28);
  font-family: system-ui, sans-serif;
}
.draw-bar[hidden] { display: none; }
.draw-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.draw-row[hidden] { display: none; }
.draw-label {
  font: 600 16px/1 system-ui, sans-serif;
  color: #555555;
  padding: 0 4px;
}
.draw-btn {
  font: 600 18px/1 system-ui, sans-serif;
  min-height: 44px;
  min-width: 44px;
  padding: 0 12px;
  border: 2px solid #222222;
  border-radius: 12px;
  background: #f4f4f4;
  color: #111111;
  cursor: pointer;
}
.draw-btn:hover { background: #e6f0ff; }
.draw-btn[aria-pressed='true'] { background: #ffe680; color: #1d1d1d; border-width: 3px; }
/* The small groups - pen sizes, eraser sizes, polygon sides and the saved
   colours - ride on the tool row, so they wrap as part of it and cost no row
   of their own. */
.draw-sizes {
  display: flex;
  align-items: center;
  gap: 6px;
}
.draw-sizes[hidden] { display: none; }
.draw-swatch {
  width: 44px;
  padding: 0;
  border-radius: 50%;
  color: transparent;
}
.draw-swatch[aria-pressed='true'] { box-shadow: 0 0 0 3px #ffe680; border-width: 4px; }
/*
 * While drawing, the page strip at the bottom is put away: its row (the third
 * row of the app's grid) is closed up, so the stage and the page take the
 * room it had. It comes back the moment drawing ends, because the body class
 * goes. This lives here, in the drawing package's own stylesheet, so the
 * drawing mode's layout is one file's business.
 */
body.drawing-on { grid-template-rows: auto 1fr 0; }
body.drawing-on .pages { display: none; }
/*
 * The bar is fixed over the bottom of the window and the body keeps room for
 * it, so the tool rail is about 70 px shorter in drawing mode. The rail's
 * tiles must keep their full height there rather than squash (their two-line
 * labels would run into the tile below): the rows stay as tall as their
 * words, and the rail scrolls with its fade and arrow, as it does when the
 * window is short.
 */
body.drawing-on .tools { grid-auto-rows: max-content; }
`;

/**
 * Put the bar's stylesheet in the document once. A second bar reuses the same
 * style element instead of piling up copies.
 * @param {Document} doc
 * @returns {HTMLStyleElement|null}
 */
function injectStyle(doc) {
  if (!doc || typeof doc.createElement !== 'function') return null;
  const existing = typeof doc.getElementById === 'function' ? doc.getElementById('drawing-bar-style') : null;
  if (existing) return existing;
  const el = doc.createElement('style');
  el.id = 'drawing-bar-style';
  el.textContent = DRAWING_BAR_CSS;
  const head = doc.head || doc.body || doc.documentElement;
  if (head) head.append(el);
  return el;
}

/**
 * A 44 px button with a plain label and a press state. `aria-pressed` is set
 * on every button, including the ones that only open something, because the
 * child's screen reader then always knows what is on and what is off.
 * @param {Document} doc
 * @param {string} label
 * @param {string} [extraClass]
 * @returns {HTMLButtonElement}
 */
function makeButton(doc, label, extraClass) {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = extraClass ? `draw-btn ${extraClass}` : 'draw-btn';
  button.textContent = label;
  button.setAttribute('aria-pressed', 'false');
  return button;
}

/** @param {Document} doc @param {string} className @returns {HTMLElement} */
function makeRow(doc, className) {
  const row = doc.createElement('div');
  row.className = className;
  return row;
}

/**
 * The plain word for a colour, so a tooltip can say "Red" instead of a code.
 * @param {string} hex lower-case `#rrggbb`
 * @returns {string}
 */
function colourName(hex) {
  const found = PALETTE.find((entry) => entry.color === hex);
  return found ? found.name : hex;
}

/**
 * The state the bar draws with, with every field made safe: a missing tool
 * falls back to the pencil, a bad colour to black, and the saved list comes
 * from this browser when the caller did not pass one.
 * @param {object} [state]
 * @returns {{ tool: string, color: string, eraserSize: number, penSize: string, polygonSides: number,
 *   mirror: boolean, menuOpen: boolean, savedColours: string[] }}
 */
function normalise(state) {
  const given = state && typeof state === 'object' ? state : {};
  const colour = cleanHex(given.color);
  const saved = Array.isArray(given.savedColours)
    ? given.savedColours.map((item) => cleanHex(item)).filter(Boolean).slice(0, MAX_SAVED)
    : savedColours();
  const size = ERASER_SIZES.some((entry) => entry.size === given.eraserSize) ? given.eraserSize : DEFAULT_ERASER_SIZE;
  const pen = PEN_SIZES.some((entry) => entry.key === given.penSize) ? given.penSize : DEFAULT_PEN_SIZE;
  const sides = POLYGON_SIDES.includes(given.polygonSides) ? given.polygonSides : DEFAULT_SIDES;
  return {
    tool: typeof given.tool === 'string' && given.tool ? given.tool : DEFAULT_TOOL,
    color: colour || '#000000',
    eraserSize: size,
    penSize: pen,
    polygonSides: sides,
    mirror: given.mirror === true,
    menuOpen: false,
    savedColours: saved,
  };
}

/**
 * Build the drawing bar.
 *
 * `state` is read once (`{ tool, color, eraserSize, penSize, polygonSides,
 * mirror, savedColours }`); the bar keeps its own copy, so tapping a tool
 * shows the new tool straight away. When the app changes the drawing from
 * somewhere else it calls `bar.refresh(state)` to show that.
 *
 * `onChange` gets one small patch per tap: `{ tool }`, `{ color }`,
 * `{ eraserSize }`, `{ penSize }`, `{ polygonSides }`, `{ mirror }` (the new
 * value) or `{ keepColour: true }` when the child asks to save the colour they
 * are using. A colour tapped while the eraser is on also carries
 * `tool: 'pencil'`, because picking a colour means "stop rubbing out".
 *
 * The bar does not add itself to the page and starts hidden-free, so the
 * caller decides where it goes and when it shows. `bar.toolRow` is its row of
 * tools, so the app can add ✅ Done to that row.
 * @param {Document} doc the document to build in
 * @param {{ tool?: string, color?: string, eraserSize?: number, penSize?: string, polygonSides?: number,
 *   mirror?: boolean, savedColours?: string[] }} [state]
 * @param {(patch: object) => void} [onChange]
 * @returns {HTMLElement} the bar; `bar.refresh(state)` re-reads a new state
 */
export function buildDrawingBar(doc, state, onChange) {
  const target = doc && typeof doc.createElement === 'function' ? doc : globalThis.document;
  if (!target) throw new Error('buildDrawingBar needs a document');
  const view = normalise(state);
  const change = typeof onChange === 'function' ? onChange : () => {};

  injectStyle(target);

  const root = target.createElement('div');
  root.className = 'draw-bar';
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Drawing tools');

  /** @type {Map<string, HTMLButtonElement>} */
  const toolButtons = new Map();
  /** @type {Map<number, HTMLButtonElement>} */
  const sizeButtons = new Map();
  /** @type {Map<string, HTMLButtonElement>} */
  const swatches = new Map();

  /** Use a colour, and stop rubbing out if that was the tool. */
  function useColour(hex) {
    const colour = cleanHex(hex);
    if (!colour) return;
    // The same colour again is not a change: an empty patch would leave a
    // do-nothing step on the Undo stack. The eraser still needs the call, to
    // put the drawing tool back.
    if (colour === view.color && view.tool !== 'eraser') return;
    view.color = colour;
    const patch = { color: colour };
    if (view.tool === 'eraser') {
      view.tool = DEFAULT_TOOL;
      patch.tool = DEFAULT_TOOL;
    }
    refresh();
    change(patch);
  }

  /** Choose a tool; picking one closes the shapes menu. */
  function useTool(id) {
    view.tool = id;
    view.menuOpen = false;
    refresh();
    change({ tool: id });
  }

  // ---- Row 1: tools, shapes, fill, pick, mirror --------------------------

  const toolRow = makeRow(target, 'draw-row draw-tools');
  const addTool = (row, tool) => {
    const button = makeButton(target, tool.label);
    button.dataset.drawingTool = tool.id;
    button.title = tool.title;
    button.addEventListener('click', () => useTool(tool.id));
    toolButtons.set(tool.id, button);
    row.append(button);
    return button;
  };
  for (const tool of TOOLS) addTool(toolRow, tool);

  // The shapes sit behind one opener: seven more buttons in a row of their
  // own keeps row 1 short enough for a small laptop.
  const menuButton = makeButton(target, '🔷 Shapes ▾');
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.title = 'Shapes: star, heart, arrow, triangle, polygon, speed lines';
  menuButton.addEventListener('click', () => {
    view.menuOpen = !view.menuOpen;
    refresh();
  });
  toolRow.append(menuButton);

  for (const tool of OTHERS) addTool(toolRow, tool);

  const mirrorButton = makeButton(target, '🪞 Mirror');
  mirrorButton.title = 'Mirror: draw both sides at once';
  mirrorButton.addEventListener('click', () => {
    view.mirror = !view.mirror;
    refresh();
    change({ mirror: view.mirror });
  });
  toolRow.append(mirrorButton);

  // ---- The pen size: S, M and L for the pencil and the brush -------------

  // The same three sizes the eraser has, for the two tools that draw a line
  // as the child moves the mouse. They sit on the tool row, where they cost
  // no row of their own (a row of their own pushed the page down by 52 px),
  // and they show for those two tools only.
  const penGroup = target.createElement('div');
  penGroup.className = 'draw-sizes';
  penGroup.dataset.penSizes = '';
  const penLabel = target.createElement('span');
  penLabel.className = 'draw-label';
  penLabel.textContent = 'Size';
  penGroup.append(penLabel);
  /** @type {Map<string, HTMLButtonElement>} */
  const penButtons = new Map();
  for (const entry of PEN_SIZES) {
    const button = makeButton(target, entry.label);
    button.dataset.penSize = entry.key;
    button.setAttribute('aria-label', `${entry.label}, ${entry.title.toLowerCase()}`);
    button.title = `${entry.title} (pencil and brush)`;
    button.addEventListener('click', () => {
      view.penSize = entry.key;
      refresh();
      change({ penSize: entry.key });
    });
    penButtons.set(entry.key, button);
    penGroup.append(button);
  }
  toolRow.append(penGroup);

  // ---- The eraser size, on the tool row too ------------------------------

  // Inline like the pen sizes, so picking the eraser does not make the page
  // jump: the bar keeps its two rows whatever tool is on.
  const eraserRow = target.createElement('div');
  eraserRow.className = 'draw-sizes';
  eraserRow.dataset.eraserSizes = '';
  const sizeLabel = target.createElement('span');
  sizeLabel.className = 'draw-label';
  sizeLabel.textContent = 'Eraser size';
  eraserRow.append(sizeLabel);
  for (const entry of ERASER_SIZES) {
    const button = makeButton(target, entry.label);
    button.dataset.eraserSize = String(entry.size);
    button.setAttribute('aria-label', `${entry.label}, ${entry.title.toLowerCase()}`);
    button.title = `${entry.title} (${entry.size} pixels)`;
    button.addEventListener('click', () => {
      view.eraserSize = entry.size;
      refresh();
      change({ eraserSize: entry.size });
    });
    sizeButtons.set(entry.size, button);
    eraserRow.append(button);
  }
  toolRow.append(eraserRow);

  const colourRow = makeRow(target, 'draw-row draw-colours');
  const colourLabel = target.createElement('span');
  colourLabel.className = 'draw-label';
  colourLabel.textContent = 'Colour';
  colourRow.append(colourLabel);
  for (const entry of PALETTE) {
    const button = makeButton(target, '⬤', 'draw-swatch');
    button.dataset.colour = entry.color;
    button.style.background = entry.color;
    button.setAttribute('aria-label', entry.name);
    button.title = `Draw in ${entry.name.toLowerCase()}`;
    button.addEventListener('click', () => useColour(entry.color));
    swatches.set(entry.color, button);
    colourRow.append(button);
  }

  // "Any colour": a real colour picker, hidden behind a big button, because a
  // tiny native swatch is hard to hit and a system colour box can cover the
  // bar on a small screen.
  const picker = target.createElement('input');
  picker.type = 'color';
  picker.setAttribute('aria-hidden', 'true');
  picker.tabIndex = -1;
  picker.style.cssText = 'position:absolute;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
  // One event, not two: 'change' is the pick the child finished. Listening to
  // 'input' as well sent { color } twice for one pick, which made a second,
  // empty Undo step.
  picker.addEventListener('change', () => useColour(picker.value));

  const anyButton = makeButton(target, '🌈 Any colour');
  anyButton.title = 'Any colour: pick from every colour there is';
  anyButton.addEventListener('click', () => {
    picker.value = view.color;
    // The input lives off-screen all the time (never `hidden`, which blocks the
    // picker in Chromium), so opening it is one click and nothing to undo.
    if (typeof picker.click === 'function') picker.click();
  });
  // The row of tools carries it, so the bar is one row shorter; the input stays
  // in the colours row, beside the swatches it stands in for.
  toolRow.append(anyButton);
  colourRow.append(picker);

  const keepButton = makeButton(target, '⭐ Keep this colour');
  keepButton.title = 'Keep the colour you are using so it is always here';
  keepButton.addEventListener('click', () => change({ keepColour: true }));
  // On the tool row with Any colour: a row of its own for one button cost more
  // height than it was worth.
  toolRow.append(keepButton);

  // The child's own colours, newest first, right after the button that adds
  // one, so a kept colour never pushes the page down with a row of its own.
  const savedRow = target.createElement('div');
  savedRow.className = 'draw-sizes';
  savedRow.dataset.savedColours = '';
  const savedLabel = target.createElement('span');
  savedLabel.className = 'draw-label';
  savedLabel.textContent = 'Saved';
  savedRow.append(savedLabel);
  toolRow.append(savedRow);

  // ---- Showing the state -------------------------------------------------

  /**
   * Draw the child's saved colours, in the order they were saved. Chips are
   * kept and updated rather than rebuilt, so a chip the child has just pressed
   * keeps its focus and their keyboard place.
   * @type {HTMLButtonElement[]}
   */
  const savedChips = [];
  function renderSaved() {
    while (savedChips.length > view.savedColours.length) savedChips.pop().remove();
    view.savedColours.forEach((hex, index) => {
      let chip = savedChips[index];
      if (!chip) {
        chip = makeButton(target, '⭐', 'draw-swatch');
        chip.addEventListener('click', () => useColour(chip.dataset.savedColour));
        savedChips.push(chip);
      }
      const name = colourName(hex);
      chip.dataset.savedColour = hex;
      chip.style.background = hex;
      chip.setAttribute('aria-label', `${name}, a colour you saved`);
      chip.title = `Use ${name} again`;
      chip.setAttribute('aria-pressed', String(hex === view.color));
      // Appending a chip already in the row just moves it, so the order is
      // always the saved order.
      savedRow.append(chip);
    });
    // No saved colours yet: the label alone is a row of nothing, so it goes
    // away until the child keeps their first colour.
    savedRow.hidden = savedChips.length === 0;
  }

  const sidesRow = target.createElement('div');
  sidesRow.className = 'draw-sizes';
  sidesRow.dataset.polygonSidesRow = '';
  const sidesLabel = target.createElement('span');
  sidesLabel.className = 'draw-label';
  sidesLabel.textContent = 'Sides';
  sidesRow.append(sidesLabel);
  /** @type {Map<number, HTMLButtonElement>} */
  const sideButtons = new Map();
  for (const sides of POLYGON_SIDES) {
    const button = makeButton(target, `${sides} sides`);
    button.dataset.polygonSides = String(sides);
    button.title = `A polygon with ${sides} sides`;
    button.addEventListener('click', () => {
      view.polygonSides = sides;
      refresh();
      change({ polygonSides: sides });
    });
    sideButtons.set(sides, button);
    sidesRow.append(button);
  }
  toolRow.append(sidesRow);

  // The shapes menu comes after row 1 so it wraps onto its own line while open
  // and takes no space at all while closed.
  const menuRow = makeRow(target, 'draw-row draw-shapes');
  menuRow.dataset.shapesMenu = '';
  for (const tool of SHAPES) addTool(menuRow, tool);

  /** Show the current state. Cheap: a few dozen attribute writes. */
  function refresh() {
    for (const [id, button] of toolButtons) button.setAttribute('aria-pressed', String(id === view.tool));
    for (const [size, button] of sizeButtons) button.setAttribute('aria-pressed', String(size === view.eraserSize));
    for (const [key, button] of penButtons) button.setAttribute('aria-pressed', String(key === view.penSize));
    for (const [colour, button] of swatches) button.setAttribute('aria-pressed', String(colour === view.color));
    for (const [sides, button] of sideButtons) button.setAttribute('aria-pressed', String(sides === view.polygonSides));
    mirrorButton.setAttribute('aria-pressed', String(view.mirror));
    menuButton.setAttribute('aria-pressed', String(view.menuOpen));
    menuButton.setAttribute('aria-expanded', String(view.menuOpen));
    menuButton.title = view.menuOpen
      ? 'Hide the shapes again'
      : 'Shapes: star, heart, arrow, triangle, polygon, speed lines';
    menuRow.hidden = !view.menuOpen;
    // A phone shows one group of buttons per line: while the shapes are open
    // they take the colours' line, so the bar keeps its height (the rule is in
    // src/ui/mobile-draw.css; nothing here changes the laptop).
    root.classList.toggle('draw-shapes-open', view.menuOpen);
    penGroup.hidden = !SIZED_TOOLS.includes(view.tool);
    eraserRow.hidden = view.tool !== 'eraser';
    sidesRow.hidden = view.tool !== 'polygon';
    renderSaved();
  }

  root.append(toolRow, menuRow, colourRow);
  // The row of tools, so the app can put a button of its own (✅ Done) on it.
  root.toolRow = toolRow;
  root.refresh = (next) => {
    if (next && typeof next === 'object') Object.assign(view, normalise(next));
    refresh();
  };
  refresh();
  return root;
}
