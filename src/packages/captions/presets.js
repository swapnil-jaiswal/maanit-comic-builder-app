/**
 * Ready-made looks for captions and speech bubbles (plan 2.2, piece 4).
 *
 * A preset is DATA, not a saved style: it is a small patch over the fields a
 * caption or bubble already has, so no preset id is ever stored in the comic
 * and every tap stays one editor command (see src/core/edits.js). Choosing
 * "Meanwhile..." writes ~150 bytes on that object; choosing nothing writes
 * none. Only non-default values are written, and only the format-v4 look
 * fields, the bubble style and the existing text fields are touched.
 *
 * The patches are meant for ONE updateObject() command each:
 *
 *     const patch = applyPreset(object, preset);
 *     editor.stack.execute(updateObject(pageId, object.id, patch));
 *
 * This module deliberately imports nothing: the look fields are plain data and
 * applyPreset() must stay usable even before src/format/look.js (piece 1)
 * lands. The unit test is what proves every patch against validateLook.
 */

/**
 * Every field a preset patch may write: the v4 look fields (bold, italic,
 * letter outline, box line, box shape) plus the text fields a caption or
 * bubble already has, and `style`, because a bubble preset that puts words on
 * paper must turn the bubble into a story box in the same command (see
 * "Spooky"). Nothing else, so a preset can never change position, size, page
 * or type.
 * @type {ReadonlyArray<string>}
 */
export const PRESET_LOOK_KEYS = Object.freeze([
  'bold', 'italic', 'outlineColor', 'outlineWidth', 'borderWidth', 'box',
  'fill', 'stroke', 'color', 'font', 'fontSize', 'text', 'style',
]);

/**
 * Build one preset and put its words both in `text` (what the panel shows as
 * the ready-made name) and in the patch (what the object receives).
 * @param {string} id stable id, never saved in the comic
 * @param {string} label button label, 18 letters or fewer
 * @param {string} emoji one emoji for the button
 * @param {object} look the look fields to write
 * @param {string} [text] words to write into an empty caption
 * @returns {{ id: string, label: string, emoji: string, text?: string, patch: object }}
 */
function preset(id, label, emoji, look, text) {
  const patch = text === undefined ? { ...look } : { ...look, text };
  const out = { id, label, emoji, patch: Object.freeze(patch) };
  if (text !== undefined) out.text = text;
  return Object.freeze(out);
}

/**
 * Captions: the narrator's little notes (8 ready-made looks).
 * Colours are picked to read on the printed page: dark words on light boxes,
 * light words on the two dark boxes.
 * @type {ReadonlyArray<object>}
 */
export const CAPTION_PRESETS = Object.freeze([
  // The plan's named example: a yellow note in italics, a plain square box.
  preset('meanwhile', 'Meanwhile', '⏳', {
    fill: '#ffe14d', bold: true, italic: true, box: 'square',
  }, 'Meanwhile...'),
  preset('later', 'Later that day', '🕔', {
    fill: '#ffd9a0', box: 'rounded', borderWidth: 3, stroke: '#8a5a1a',
  }, 'Later that day...'),
  preset('elsewhere', 'Elsewhere', '🧭', {
    fill: '#cfe8ff', box: 'rounded', borderWidth: 3, stroke: '#3d6ea8',
  }, 'Elsewhere...'),
  preset('morning', 'The next morning', '🌅', {
    fill: '#e6f6c8', color: '#2f4a12', bold: true, box: 'rounded',
  }, 'The next morning'),
  preset('end', 'The end', '🎬', {
    fill: '#2a2430', color: '#ffffff', bold: true, box: 'rounded', borderWidth: 4, stroke: '#ffe14d',
  }, 'The end'),
  preset('scary', 'Scary', '👻', {
    fill: '#241a2e', color: '#ffffff', bold: true, box: 'torn', borderWidth: 3, stroke: '#7a2f8f',
  }, 'Something moved...'),
  preset('narrator', 'Narrator', '📜', {
    fill: '#cfe0ff', color: '#10214d', italic: true, box: 'rounded', borderWidth: 3, stroke: '#36518f',
  }),
  preset('sign', 'Sign', '🪧', {
    fill: '#d9a066', color: '#3a2410', stroke: '#6b4a2a', borderWidth: 6, box: 'rounded',
  }, 'Sign'),
]);

/**
 * Speech bubbles (5 ready-made looks). A bubble's shape comes from its `style`
 * (piece 2/captions_ui), which is why "Spooky" writes `style: 'narrator'` with
 * its torn box: a box shape belongs to a caption or a story box only, so on a
 * speech bubble the box alone would be a comic the format refuses. One patch,
 * one command, and the bubble really is the torn story box it promises.
 * @type {ReadonlyArray<object>}
 */
export const BUBBLE_PRESETS = Object.freeze([
  // The plain look, and the way back from any fancy one: its patch is built
  // per object by normalPatch() (see `reset` below), because the legacy look
  // of a bubble, a caption and a sound word is not the same.
  Object.freeze({
    id: 'normal', label: 'Normal', emoji: '💬', patch: Object.freeze({}), reset: true,
  }),
  preset('loud', 'Loud', '📢', {
    bold: true, stroke: '#e01b2b', borderWidth: 6,
  }),
  preset('quiet', 'Quiet', '🤫', {
    italic: true, color: '#7a7a7a',
  }),
  preset('robot', 'Robot', '🤖', {
    font: 'core/blocky', fill: '#1d2b1d', color: '#7dff8a', stroke: '#3f6b45', borderWidth: 4,
  }),
  preset('spooky', 'Spooky', '🦇', {
    style: 'narrator', fill: '#4b2a72', color: '#f2e6ff', box: 'torn', borderWidth: 4, stroke: '#2b1450',
  }),
]);

/**
 * Does this object already carry words the child typed? A blank or
 * spaces-only text box counts as empty.
 * @param {object} object a caption or bubble
 * @returns {boolean}
 */
function hasWords(object) {
  return !!object && typeof object.text === 'string' && object.text.trim().length > 0;
}

/** The font every text object starts with (DEFAULT_FONT in src/format/comic.js). */
const LEGACY_FONT = 'core/comic-body';

/**
 * Every optional version 4 look field, written as a removal: a patch key set to
 * undefined deletes it (src/core/edits.js applyPatch), so the field goes back
 * to being absent and the object costs the bytes it did before any preset.
 * A sound word cannot hold `borderWidth` and a speech bubble cannot hold `box`,
 * so removing them is the only way a reset can mention them on every kind of
 * object and stay valid.
 * @type {Readonly<Record<string, undefined>>}
 */
const NO_LOOK = Object.freeze({
  bold: undefined,
  italic: undefined,
  outlineColor: undefined,
  outlineWidth: undefined,
  borderWidth: undefined,
  box: undefined,
});

/**
 * The plain look a "Normal" tap puts back, by kind of text object: the values
 * createObject() gives these fields (TYPE_DEFAULTS in src/format/comic.js), so
 * the object reads exactly like one the child has never restyled. The paper
 * colour differs per kind, which is why this is a table and not one patch; the
 * words themselves are never in it, so the child's own words always stay.
 * @type {Readonly<Record<string, Readonly<Record<string, unknown>>>>}
 */
const LEGACY_LOOK = Object.freeze({
  bubble: Object.freeze({
    style: 'speech', fill: '#ffffff', stroke: '#000000', color: '#000000',
    font: LEGACY_FONT, fontSize: null,
  }),
  caption: Object.freeze({
    fill: '#fff6c8', stroke: '#000000', color: '#000000',
    font: LEGACY_FONT, fontSize: null,
  }),
  sfx: Object.freeze({
    fill: '#ffdd00', stroke: '#000000', color: '#000000',
    font: LEGACY_FONT, fontSize: null,
  }),
});

/**
 * The reset patch a "Normal" tap writes onto one text object: the legacy
 * fields back at their old values, every optional look field removed, and no
 * `text` key at all - so a bubble styled by "Robot" or "Spooky" goes back to
 * being a plain black-on-white speech bubble, and the words the child typed
 * are still there.
 *
 * A fresh object every time, so a caller can never change the table.
 * @param {string} [type] 'bubble', 'caption' or 'sfx'; anything else is a bubble
 * @returns {object} a patch for one updateObject() command
 */
export function normalPatch(type) {
  const legacy = LEGACY_LOOK[type] || LEGACY_LOOK.bubble;
  return { ...NO_LOOK, ...legacy };
}

/**
 * The patch to apply for one preset on one object. A fresh object each time,
 * so a caller can never change the presets by changing what it gets back.
 *
 * The preset's words are written only when the object has none: a child who
 * typed "Look out!" and then taps "Meanwhile..." keeps their words and gets
 * the look. Presets without words ("Narrator", "Loud"...) never touch text.
 *
 * A preset marked `reset` ("Normal") has no patch of its own: normalPatch()
 * builds one for the kind of object in front of the child, so the same button
 * undoes a fancy look on a bubble, a caption or a sound word.
 *
 * @param {object} object the caption or bubble about to be restyled
 * @param {{ patch: object, text?: string, reset?: boolean }} preset a ready-made preset
 * @returns {object} a patch for one updateObject() command
 */
export function applyPreset(object, preset) {
  if (!preset || !preset.patch || typeof preset.patch !== 'object') {
    throw new TypeError('applyPreset needs a preset with a patch');
  }
  const patch = preset.reset === true
    ? { ...normalPatch(object && object.type), ...preset.patch }
    : { ...preset.patch };
  const words = typeof preset.text === 'string' && preset.text.length > 0
    ? preset.text
    : (typeof patch.text === 'string' ? patch.text : '');
  if (hasWords(object)) delete patch.text;
  else if (words) patch.text = words;
  else delete patch.text;
  return patch;
}
