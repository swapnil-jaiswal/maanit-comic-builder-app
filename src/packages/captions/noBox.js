/**
 * "No box" captions: words written straight on the picture (F4, piece D1).
 *
 * A caption is a coloured box with words in it. A child may want the words of
 * "Story title" or "Later that night..." to sit on the drawing itself, as a
 * comic's cover does. That is `box: 'none'`: no paper and no box line, just the
 * letters - so the letters get a thin outline and a colour that reads on the
 * picture (see contrast.js).
 *
 * Everything here is DATA or arithmetic, because it has to hold for the screen,
 * the PNG, the PDF and print alike: a function turns the child's tap into the
 * smallest patch one updateObject() command carries.
 */

/** The `box` value that draws no paper at all. */
export const NO_BOX = 'none';

/** Space kept between a snapped caption and its panel's edge, in page units. */
export const SNAP_MARGIN = 24;

/**
 * The thin letter outline a "No box" caption is given automatically: the same
 * width as the "Black" and "White" buttons of the style panel, so it is the
 * outline the child already knows, switched on.
 */
export const NO_BOX_OUTLINE_WIDTH = 3;

/** The three snap buttons, in the order they appear in the panel. */
export const SNAP_PLACES = Object.freeze([
  Object.freeze({ id: 'top', label: '⬆ Top', text: 'Top' }),
  Object.freeze({ id: 'bottom', label: '⬇ Bottom', text: 'Bottom' }),
  Object.freeze({ id: 'corner', label: '↖ Corner', text: 'Corner' }),
]);

/**
 * The two ready-made "No box" looks. They are data like the presets of
 * presets.js: a small patch over the caption's own fields, applied in one
 * command, so no look id is ever saved in the comic.
 *
 * "Story title" writes no words at all: the title of a comic is the child's.
 * "Place and time" writes no words either - its example ("Later that night…")
 * is a placeholder in the panel, never typed into the caption.
 */
export const NO_BOX_LOOKS = Object.freeze([
  Object.freeze({
    id: 'story-title',
    label: 'Story title',
    emoji: '💥',
    hint: 'Big letters across the top of the panel. Type the title.',
    patch: Object.freeze({ box: NO_BOX, fontSize: 80, bold: true, align: 'center' }),
    place: 'top',
  }),
  Object.freeze({
    id: 'place-time',
    label: 'Place and time',
    emoji: '🕰',
    hint: 'Small letters in the corner. Type the place and time, like "Later that night…".',
    patch: Object.freeze({ box: NO_BOX, fontSize: 28, align: 'left' }),
    place: 'corner',
  }),
]);

/**
 * Is this object a caption whose words sit straight on the picture?
 * @param {object} object
 * @returns {boolean}
 */
export function isNoBox(object) {
  return !!object && typeof object === 'object' && object.box === NO_BOX;
}

/**
 * Does this caption draw its paper (a Rect or a torn Path) this time? A "No
 * box" caption draws neither, and so draws no box line either: the whole frame
 * part is left out, not merely made transparent.
 * @param {object} object
 * @returns {boolean}
 */
export function drawsPaper(object) {
  return !isNoBox(object);
}

/**
 * The patch a tap on "No box" writes: the paper goes, the letter outline comes
 * on thin, and the letters take the ink that reads on the picture. One command,
 * so one Undo puts the box and its colours back.
 * @param {object} object the caption as it is now
 * @param {{ color: string, outlineColor: string }} ink from contrast.chooseInk()
 * @returns {object} a patch for one updateObject() command
 */
export function noBoxPatch(object, ink) {
  /** @type {Record<string, unknown>} */
  const patch = { box: NO_BOX };
  const colour = ink && typeof ink.color === 'string' ? ink.color : '#ffffff';
  const outline = ink && typeof ink.outlineColor === 'string' ? ink.outlineColor : '#000000';
  if (object.color !== colour) patch.color = colour;
  if (object.outlineColor !== outline) patch.outlineColor = outline;
  if (Number(object.outlineWidth) !== NO_BOX_OUTLINE_WIDTH) patch.outlineWidth = NO_BOX_OUTLINE_WIDTH;
  return patch;
}

/**
 * The patch the "Pick for me" button writes on any caption: the letters' colour
 * and their outline, chosen from the picture. Kept as the same field names the
 * style panel already writes, so the child can change the colour afterwards.
 * @param {object} object
 * @param {{ color: string, outlineColor: string }} ink from contrast.chooseInk()
 * @returns {object}
 */
export function pickPatch(object, ink) {
  /** @type {Record<string, unknown>} */
  const patch = {};
  if (object.color !== ink.color) patch.color = ink.color;
  if (object.outlineColor !== ink.outlineColor) patch.outlineColor = ink.outlineColor;
  if (Number(object.outlineWidth) !== NO_BOX_OUTLINE_WIDTH) patch.outlineWidth = NO_BOX_OUTLINE_WIDTH;
  return patch;
}

/**
 * The frame of the panel an object sits in, in page units, or null.
 *
 * The panel is asked for by the object's own `panelId` first; a caption the
 * child placed inside neither panel (or on a page of one panel with no frames)
 * falls back to its nearest panel on the page. A page with no panels at all
 * answers null and the snap buttons do nothing.
 * @param {object} page
 * @param {object} object
 * @returns {{ x: number, y: number, w: number, h: number } | null}
 */
export function frameFor(page, object) {
  const panels = page && Array.isArray(page.panels) ? page.panels.filter((p) => p && Number.isFinite(p.w) && Number.isFinite(p.h)) : [];
  if (panels.length === 0) return null;
  const own = object && object.panelId ? panels.find((p) => p.id === object.panelId) : null;
  const panel = own || nearestPanel(panels, object);
  return panel ? { x: panel.x, y: panel.y, w: panel.w, h: panel.h } : null;
}

/**
 * The panel whose middle is closest to the object's middle.
 * @param {object[]} panels
 * @param {object} object
 * @returns {object}
 */
function nearestPanel(panels, object) {
  const cx = (Number(object && object.x) || 0) + (Number(object && object.w) || 0) / 2;
  const cy = (Number(object && object.y) || 0) + (Number(object && object.h) || 0) / 2;
  let best = panels[0];
  let bestAt = Infinity;
  for (const panel of panels) {
    const dx = panel.x + panel.w / 2 - cx;
    const dy = panel.y + panel.h / 2 - cy;
    const at = dx * dx + dy * dy;
    if (at < bestAt) {
      bestAt = at;
      best = panel;
    }
  }
  return best;
}

/** One page unit, rounded and never negative zero. */
function round(value) {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * The patch that moves a caption to an edge or corner of a panel, keeping its
 * size: "⬆ Top" centres it across the panel's top edge, "⬇ Bottom" across its
 * foot, "↖ Corner" puts it in the top-left corner. Every position keeps
 * SNAP_MARGIN from the panel's edge and never leaves the panel.
 * @param {object} object
 * @param {{ x: number, y: number, w: number, h: number }} frame
 * @param {'top' | 'bottom' | 'corner'} place
 * @returns {{ x: number, y: number }} a patch for one updateObject() command
 */
export function snapPatch(object, frame, place) {
  const w = Math.max(1, Number(object.w) || 1);
  const h = Math.max(1, Number(object.h) || 1);
  const margin = Math.max(0, Math.min(SNAP_MARGIN, frame.w / 4, frame.h / 4));
  const left = frame.x + margin;
  const right = frame.x + frame.w - margin - w;
  const top = frame.y + margin;
  const bottom = frame.y + frame.h - margin - h;
  /**
   * A caption wider or taller than its panel keeps the panel's top-left corner:
   * the far edge is then behind the near one, and the near edge always wins.
   */
  const fit = (value, near, far) => Math.max(near, Math.min(value, Math.max(near, far)));
  if (place === 'bottom') {
    return { x: round(fit(left + (frame.w - margin * 2 - w) / 2, left, right)), y: round(fit(bottom, top, bottom)) };
  }
  if (place === 'corner') return { x: round(fit(left, left, right)), y: round(fit(top, top, bottom)) };
  return { x: round(fit(left + (frame.w - margin * 2 - w) / 2, left, right)), y: round(fit(top, top, bottom)) };
}
