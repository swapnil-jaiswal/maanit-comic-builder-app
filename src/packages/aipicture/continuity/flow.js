/**
 * The dialog's continuity choices turned into request options and a pending
 * note (owner: C7). Pure, so index.js stays thin and this is unit tested.
 */

/** The three choices, in the order the box shows them. */
const CHOICES = Object.freeze(['moment', 'newTime', 'newPlace']);

/**
 * The look to hand to buildRequest: a copy of comic.artLook, or null.
 * @param {{ style?: string, light?: string } | null | undefined} artLook
 * @returns {{ style?: string, light?: string } | null}
 */
function lookOf(artLook) {
  if (!artLook || typeof artLook !== 'object') return null;
  const look = {};
  if (typeof artLook.style === 'string' && artLook.style) look.style = artLook.style;
  if (typeof artLook.light === 'string' && artLook.light) look.light = artLook.light;
  return Object.keys(look).length > 0 ? look : null;
}

/**
 * The choice the box is showing; anything unknown is the default.
 * @param {ContinueState} state
 * @returns {'moment'|'newTime'|'newPlace'}
 */
function choiceOf(state) {
  const choice = state && state.choice;
  return CHOICES.includes(choice) ? choice : 'moment';
}

/**
 * @typedef {object} ContinueState
 * @property {boolean} ticked
 * @property {'moment'|'newTime'|'newPlace'} choice
 * @property {boolean} pictureCopied  the picture step was done (C) or mode 'one' (B)
 */

/**
 * The extra buildRequest options for a scene/panel request.
 * - mode not 'scene'/'panel', or last null: { continuity: null, artLook: comic look or null }
 * - unticked: { continuity: null, artLook }
 * - ticked: { continuity: { choice, previousWords: last.scene.words || null,
 *   hasPicture: state.pictureCopied }, artLook }
 * @param {'scene'|'panel'|string} mode
 * @param {ContinueState} state
 * @param {{ scene: import('./scenes.js').Scene } | null} last
 * @param {{ style?: string, light?: string } | null | undefined} artLook comic.artLook
 * @returns {{ continuity: object | null, artLook: object | null }}
 */
export function requestOptions(mode, state, last, artLook) {
  const artLookOut = lookOf(artLook);
  if (mode !== 'scene' && mode !== 'panel') return { continuity: null, artLook: artLookOut };
  if (!state || state.ticked !== true || !last) return { continuity: null, artLook: artLookOut };
  const scene = last.scene && typeof last.scene === 'object' ? last.scene : {};
  const words = typeof scene.words === 'string' && scene.words ? scene.words : null;
  return {
    continuity: { choice: choiceOf(state), previousWords: words, hasPicture: state.pictureCopied === true },
    artLook: artLookOut,
  };
}

/**
 * The pending note for the words just copied (passed to notePending).
 * choice is null and continued false when unticked or when last is null.
 * @param {{ comicId: string, words: string, mode: 'scene'|'panel', camera: string | null,
 *   now: number }} copy
 * @param {ContinueState} state
 * @param {object | null} last
 * @returns {import('./pending.js').Pending}
 */
export function pendingFor(copy, state, last) {
  const going = Boolean(state && state.ticked === true && last);
  return {
    comicId: copy.comicId,
    words: copy.words,
    mode: copy.mode,
    choice: going ? choiceOf(state) : null,
    continued: going,
    camera: typeof copy.camera === 'string' && copy.camera ? copy.camera : null,
    at: copy.now,
  };
}
