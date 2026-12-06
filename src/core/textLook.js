/**
 * The look of a text object: fonts, sizes, Fabric text options, box shapes and
 * the patch that changes one of them.
 *
 * Bubbles, captions and sound words all draw words, so they share this file
 * instead of three copies of the same rules (plan 2.2). Nothing here touches
 * the DOM, Fabric.js or the comic document: every function takes a plain
 * object and returns a plain object, so it can be unit tested in Node.
 *
 * Field names and limits come from the format plan (section 1). Defaults are
 * never written, so an old comic keeps its exact byte count.
 *
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ ref: string, label: string, stack: string }} FontChoice
 * @typedef {{ points: Point[], d: string, radius: number, teeth: number }}
 *   BoxPath
 */

/** The font every text object starts with (same as DEFAULT_FONT in the format). */
const DEFAULT_FONT = 'core/comic-body';
/** Black letters need no option: it is Fabric's own default text colour. */
const DEFAULT_TEXT_COLOUR = '#000000';
/** An outline with no colour picked yet is white, the friendliest default. */
const DEFAULT_OUTLINE_COLOUR = '#ffffff';
/** Size used to scale an outline when the renderer has not measured yet. */
const FALLBACK_SIZE = 40;
/** Outlines are at least 1 px wide (a sound word's default outline). */
const MIN_SFX_OUTLINE = 1;
/** A sound word's own stroke is this share of its letter size (see sfx below). */
const SFX_OUTLINE_SHARE = 0.08;
/** The only colour form the format stores. */
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

/**
 * Read a colour field, lower-case, or null when it is not a colour.
 * @param {unknown} raw
 * @returns {string | null}
 */
function readColour(raw) {
  return typeof raw === 'string' && HEX_COLOUR.test(raw.trim()) ? raw.trim().toLowerCase() : null;
}

/**
 * The font menu: five names a child understands, each backed by fonts already
 * installed on Windows or Linux. No download, no network, no licence question.
 * @type {ReadonlyArray<FontChoice>}
 */
export const FONT_CHOICES = Object.freeze([
  { ref: 'core/comic-body', label: 'Comic', stack: '"Comic Neue", "Comic Sans MS", "Chalkboard SE", "Comic Relief", sans-serif' },
  { ref: 'core/hand', label: 'Handwriting', stack: '"Segoe Print", "Bradley Hand", "Ink Free", "Comic Sans MS", cursive' },
  { ref: 'core/blocky', label: 'Blocky', stack: '"Arial Black", Impact, Haettenschweiler, "DejaVu Sans", sans-serif' },
  { ref: 'core/round', label: 'Round', stack: '"Trebuchet MS", "Verdana", "DejaVu Sans", "Comic Sans MS", sans-serif' },
  { ref: 'core/serif', label: 'Book', stack: 'Georgia, "Times New Roman", "Liberation Serif", serif' },
]);

/**
 * The size buttons. `Fit` means "shrink the words to fill the box" and is
 * stored as null; the rest are fixed page units.
 * @type {Readonly<{ Fit: null, S: number, M: number, L: number, XL: number }>}
 */
export const SIZE_STEPS = Object.freeze({ Fit: null, S: 28, M: 40, L: 56, XL: 80 });

/** The box shapes a caption or a story box can have. */
export const LOOK_BOXES = Object.freeze(['square', 'rounded', 'torn']);

/**
 * Tell the font registry about the five choices, so measuring, drawing and
 * export all use the same family (src/core/fonts.js does the bookkeeping).
 * @param {(ref: string, family: string) => void} registerFont
 */
export function registerLookFonts(registerFont) {
  if (typeof registerFont !== 'function') throw new TypeError('registerLookFonts needs a registerFont function');
  for (const choice of FONT_CHOICES) registerFont(choice.ref, choice.stack);
}

// ------------------------------------------------------------ text options ---

/**
 * The colour of the letters. A sound word paints its own `fill` (the word's
 * colour, its box is invisible), every other text object paints `color`.
 * @param {object} object
 * @returns {string | null} lower-case #rrggbb, or null when unreadable
 */
function textColour(object) {
  return readColour(object.type === 'sfx' ? object.fill : object.color);
}

/**
 * The outline width in page units: the setting scales with the letters, so an
 * XL caption and an S one look the same (plan 2.2), and it never goes under
 * 2 px, where Fabric's stroke turns muddy (plan 2.2 risks).
 * @param {object} object
 * @param {number} fontSize
 * @returns {number} 0 when there is no outline
 */
export function outlineWidthOf(object, fontSize) {
  const set = Number(object.outlineWidth);
  if (!Number.isFinite(set) || set <= 0) return 0;
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : FALLBACK_SIZE;
  return Math.max(2, (set * size) / 40);
}

/**
 * The Fabric text options for one object: bold, italic, the letters' colour and
 * the outline (drawn under the letters with paintFirst 'stroke', so they stay
 * readable in a JPEG or a print-out).
 *
 * Only what differs from Fabric's defaults is returned, so an object with none
 * of the new fields gets exactly the options the old renderers passed.
 *
 * A sound word is the one exception, and it is today's look, not a new one
 * (src/packages/captions/index.js draws it): it always shouts in bold, and its
 * own `stroke` is the outline around the letters, 8% of the letter size wide.
 * The version 4 fields win over that: a chosen outline colour or width is used
 * as given, and an outline width of 0 turns the outline off.
 * @param {object} object a bubble, caption or sfx
 * @param {number | null} [fontSize] the size the renderer will draw at
 * @returns {{ fontWeight: string, fontStyle: string, stroke: string | null,
 *   fill?: string, strokeWidth?: number, paintFirst?: string }}
 */
export function textOptions(object, fontSize) {
  const o = object && typeof object === 'object' ? object : {};
  const size = Number.isFinite(fontSize) ? fontSize : o.fontSize;
  const isSfx = o.type === 'sfx';
  /** @type {{ fontWeight: string, fontStyle: string, stroke: string | null,
   *   fill?: string, strokeWidth?: number, paintFirst?: string }} */
  const options = {
    // A sound word is bold unless the child says otherwise.
    fontWeight: (isSfx ? o.bold !== false : o.bold === true) ? 'bold' : 'normal',
    fontStyle: o.italic === true ? 'italic' : 'normal',
    stroke: null,
  };
  const colour = textColour(o);
  if (colour !== null && colour !== DEFAULT_TEXT_COLOUR) options.fill = colour;
  const width = outlineWidthOf(o, size);
  const sfxOutline = isSfx && o.outlineWidth === undefined;
  if (width > 0 || sfxOutline) {
    // The child's outline colour, else the object's own look: a sound word
    // keeps its `stroke`, anything else keeps the friendly white default.
    const outline = readColour(o.outlineColor) || (isSfx ? readColour(o.stroke) : DEFAULT_OUTLINE_COLOUR);
    const strokeWidth = width > 0
      ? width
      : Math.max(MIN_SFX_OUTLINE, Math.round((Number.isFinite(size) && size > 0 ? size : FALLBACK_SIZE) * SFX_OUTLINE_SHARE));
    if (outline !== null) {
      options.stroke = outline;
      options.strokeWidth = strokeWidth;
      options.paintFirst = 'stroke';
    }
  }
  return options;
}

// ---------------------------------------------------------------- box shape ---

/** Round to 2 decimals and never return -0, so paths stay short and clean. */
function n(value) {
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

/** One point as path data ("x y"). @param {Point} p */
function pt(p) {
  return `${n(p.x)} ${n(p.y)}`;
}

/**
 * A 32-bit hash of a seed (an object id), so the same torn paper looks the same
 * every time the page is drawn - including in print and in the reader.
 * @param {string | number} seed
 * @returns {number} a positive 32-bit integer
 */
function hashCode(seed) {
  const text = String(seed === undefined || seed === null ? '' : seed);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A tiny deterministic random number source (xorshift32). Same seed, same
 * numbers; different seed, different numbers.
 * @param {number} seed
 * @returns {() => number} numbers in [0, 1)
 */
function randomFrom(seed) {
  let state = seed || 1;
  return () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

/**
 * The torn-paper outline: a jagged top edge and a jagged bottom edge, the two
 * sides straight. The teeth point inwards, so the paper always stays inside
 * its own box - text never lands on empty space.
 * @param {number} w @param {number} h @param {number} seed
 * @returns {{ points: Point[], teeth: number, radius: number }}
 */
function tornOutline(w, h, seed) {
  const random = randomFrom(hashCode(seed));
  const teeth = 14 + Math.floor(random() * 9);
  const step = w / teeth;
  // A tooth is at most 10 page units deep, and never more than a tenth of the
  // box, so a thin caption still has room for its words.
  const depth = Math.max(1, Math.min(10, h * 0.08));
  /** @type {Point[]} */
  const points = [];
  // Top edge, left to right: a valley on every tooth line, a tip between two.
  for (let i = 0; i < teeth; i++) {
    const x0 = i * step;
    points.push({ x: n(x0), y: 0 });
    points.push({ x: n(x0 + step / 2), y: n(depth * (0.35 + random() * 0.65)) });
  }
  points.push({ x: n(w), y: 0 });
  // Right side, down.
  points.push({ x: n(w), y: n(h) });
  // Bottom edge, right to left, with its own random teeth.
  for (let i = teeth - 1; i >= 0; i--) {
    const x0 = i * step;
    points.push({ x: n(x0 + step / 2), y: n(h - depth * (0.35 + random() * 0.65)) });
    points.push({ x: n(x0), y: n(h) });
  }
  // Left side, back up to the first point (the path closes itself).
  return { points, teeth, radius: 0 };
}

/**
 * The outline of a caption's or story box's shape, as a closed point list and
 * as SVG path data (what `fabric.Path` takes).
 *
 * - square: the four corners.
 * - rounded: the four corners, with a radius of at most 24 units and at most a
 *   sixth of the box; the path rounds them.
 * - torn: a jagged top and bottom edge, 14 to 22 teeth, always the same for
 *   one seed, so the paper never "moves" between draws or exports.
 *
 * Every point lies inside (0, 0) to (w, h).
 * @param {string} box one of LOOK_BOXES
 * @param {number} w
 * @param {number} h
 * @param {string | number} seed the object's id, so the paper is stable
 * @returns {BoxPath}
 */
export function boxPath(box, w, h, seed) {
  const width = Number.isFinite(w) && w > 0 ? w : 1;
  const height = Number.isFinite(h) && h > 0 ? h : 1;
  const shape = LOOK_BOXES.includes(box) ? box : 'square';
  if (shape === 'torn') {
    const { points, teeth, radius } = tornOutline(width, height, seed);
    let d = `M ${pt(points[0])}`;
    for (let i = 1; i < points.length; i++) d += ` L ${pt(points[i])}`;
    return { points, d: `${d} Z`, radius, teeth };
  }
  const points = [
    { x: 0, y: 0 },
    { x: n(width), y: 0 },
    { x: n(width), y: n(height) },
    { x: 0, y: n(height) },
  ];
  if (shape === 'square') return { points, d: `M ${pt(points[0])} L ${pt(points[1])} L ${pt(points[2])} L ${pt(points[3])} Z`, radius: 0, teeth: 0 };
  const radius = n(Math.min(24, width / 6, height / 6));
  const right = n(width - radius);
  const bottom = n(height - radius);
  const d = `M ${radius} 0 L ${right} 0 A ${radius} ${radius} 0 0 1 ${n(width)} ${radius} ` +
    `L ${n(width)} ${bottom} A ${radius} ${radius} 0 0 1 ${right} ${n(height)} ` +
    `L ${radius} ${n(height)} A ${radius} ${radius} 0 0 1 0 ${bottom} ` +
    `L 0 ${radius} A ${radius} ${radius} 0 0 1 ${radius} 0 Z`;
  return { points, d, radius, teeth: 0 };
}

// -------------------------------------------------------------------- patch ---

/**
 * The documented default of each optional look field. A field that is absent
 * from this table (fill, borderWidth, stroke, align) has no default: it is
 * only written when the child picks something.
 */
const LOOK_DEFAULTS = Object.freeze({
  bold: false,
  italic: false,
  outlineColor: null,
  outlineWidth: 0,
  box: 'square',
  font: DEFAULT_FONT,
  fontSize: null,
  color: DEFAULT_TEXT_COLOUR,
});

/**
 * The fields lookPatch may write. Anything else in a change object (text, x,
 * fontSize of an unrelated tool, a typo) is ignored, so a preset can never
 * smuggle a wrong field into the comic and break the byte count.
 */
const LOOK_FIELDS = Object.freeze(Object.keys(LOOK_DEFAULTS).concat(['fill', 'borderWidth']));

/**
 * Fields the format allows to be absent. When one goes back to its default the
 * key is removed instead of written (value undefined), which keeps old comics
 * and their byte counts unchanged.
 */
const OPTIONAL_FIELDS = new Set(['bold', 'italic', 'outlineColor', 'outlineWidth', 'borderWidth', 'box']);

/** The ranges the format expects, so a slider cannot produce an invalid comic. */
const RANGES = Object.freeze({ outlineWidth: [0, 12], borderWidth: [0, 16], fontSize: [8, 400] });

/**
 * Can this object hold this field at all? Two look fields belong to some kinds
 * of object only (src/format/look.js refuses the rest):
 * - `box` is the paper a caption or a story box sits on, so only a caption and
 *   a narrator bubble may carry it;
 * - `borderWidth` is the line round a box, so a sound word (whose box is
 *   invisible) may not carry it.
 * Writing one of them anyway would save a comic validateComic rejects, so the
 * patch drops it instead.
 * @param {string} field
 * @param {object} object the object as it is now
 * @returns {boolean}
 */
export function holdsLookField(field, object) {
  if (field === 'box') {
    return object.type === 'caption' || (object.type === 'bubble' && object.style === 'narrator');
  }
  if (field === 'borderWidth') return object.type !== 'sfx';
  return true;
}

/**
 * Clean one incoming value: colours are lower-case hex, numbers are numbers in
 * their documented range, and an empty string means "not set".
 * @param {string} field @param {unknown} raw
 * @returns {string | number | boolean | null | undefined}
 */
function clean(field, raw) {
  // "Fit" is a real size and is written as null, never deleted.
  if (field === 'fontSize' && raw === null) return null;
  if (raw === undefined || raw === null || raw === '') {
    return OPTIONAL_FIELDS.has(field) ? LOOK_DEFAULTS[field] : undefined;
  }
  if (field === 'bold' || field === 'italic') return raw === true;
  if (field === 'fontSize') {
    const size = Number(raw);
    if (!Number.isFinite(size) || size <= 0) return undefined;
    return Math.min(RANGES.fontSize[1], Math.max(RANGES.fontSize[0], Math.round(size)));
  }
  if (field === 'outlineWidth' || field === 'borderWidth') {
    const value = Number(raw);
    if (!Number.isFinite(value)) return OPTIONAL_FIELDS.has(field) ? LOOK_DEFAULTS[field] : undefined;
    return Math.min(RANGES[field][1], Math.max(RANGES[field][0], value));
  }
  if (field === 'box') return LOOK_BOXES.includes(raw) ? raw : undefined;
  if (field === 'font') {
    return FONT_CHOICES.some((choice) => choice.ref === raw) ? raw : undefined;
  }
  if (field === 'color' || field === 'fill' || field === 'outlineColor') {
    const colour = String(raw).trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(colour)) return colour;
    return OPTIONAL_FIELDS.has(field) ? LOOK_DEFAULTS[field] : undefined;
  }
  return undefined;
}

/**
 * The same value in comparable form: a field that is not set looks exactly like
 * its default, so "no change" is never written as a change.
 * @param {string} field @param {object} object
 * @returns {unknown}
 */
function current(field, object) {
  const has = Object.prototype.hasOwnProperty.call(object, field);
  const value = has ? clean(field, object[field]) : undefined;
  if (value !== undefined) return value;
  return LOOK_DEFAULTS[field];
}

/**
 * Turn a change made in the style popover into the smallest patch the editor
 * needs: only the fields whose value really changes, a field that returns to
 * its default is deleted (value undefined) rather than stored again, and a
 * field the object cannot hold (a box shape on a speech bubble, a box line on a
 * sound word) is dropped, so the patch always leaves a valid comic.
 *
 * One tap is one command, so this is the patch such a command carries
 * (src/core/edits.js applies it, src/core/sizeBudget.js counts it).
 * @param {object} object the text object as it is now
 * @param {object} change only the fields the child touched
 * @returns {object} a patch; an empty object when nothing changed
 */
export function lookPatch(object, change) {
  const from = object && typeof object === 'object' ? object : {};
  /** @type {Record<string, unknown>} */
  const patch = {};
  if (!change || typeof change !== 'object') return patch;
  for (const field of Object.keys(change)) {
    if (!LOOK_FIELDS.includes(field)) continue;
    // A field this object cannot hold is no change, never a broken comic.
    if (!holdsLookField(field, from)) continue;
    const next = clean(field, change[field]);
    const own = Object.prototype.hasOwnProperty.call(from, field);
    if (next === undefined) {
      // A field the format requires is never removed: junk is no change.
      if (OPTIONAL_FIELDS.has(field) && own) patch[field] = undefined;
      continue;
    }
    if (next === current(field, from)) continue;
    // Back to the documented default: drop the field instead of storing it.
    if (OPTIONAL_FIELDS.has(field) && LOOK_DEFAULTS[field] === next) {
      if (own) patch[field] = undefined;
      continue;
    }
    patch[field] = next;
  }
  return patch;
}
