/**
 * The words that carry one scene on to the next (owner: C2). Pure, no DOM.
 * request.js (also C2) uses these inside buildRequest.
 *
 * The tables the look line quotes (STYLE_WORDS, LIGHTS) live in request.js, the
 * file that puts them in every request, so the two never drift apart. The
 * import runs the other way too, which is safe: neither file reads the other's
 * values while its own module is still being set up, only inside a function.
 */

import { LIGHTS, STYLE_WORDS } from '../request.js';

/** @typedef {'moment' | 'newTime' | 'newPlace'} ContinueChoice */
/** @typedef {{ style?: string, light?: string }} ArtLook */

/** The radio labels, in the order the box shows them; 'moment' is the default. */
export const CHOICE_LABELS = Object.freeze({
  moment: 'Same place, a moment later',
  newTime: 'Same place, new time',
  newPlace: 'New place, same style',
});
export const DEFAULT_CHOICE = 'moment';
/** The tip added to the steps whenever the box is ticked. */
export const STAY_TIP = 'Stay in the same ChatGPT chat, so it remembers the last picture.';
/** Said for a background with no saved words (decision 4). */
export const MATCH_LINE = 'Match this place and style.';
/** The order the camera suggestion walks: wide, then closer, then a new angle. */
export const CAMERA_ORDER = Object.freeze(['far', 'eye', 'close', 'above']);
/** Longest piece of the earlier words quoted back. */
export const MAX_PREVIOUS = 400;

/**
 * What each of the three choices asks for, as one sentence. The child never
 * sees these: they only go into the request pasted into ChatGPT.
 * @type {Object<string, string>}
 */
const CHOICE_LINES = Object.freeze({
  moment: 'Same place, the same things and the same light, a moment later.',
  newTime: 'Same place and the same things, but a new time or weather.',
  newPlace: 'A new place in the same art style, with the same colours and light.',
});

/** Said when the picture came but its words did not (decision 4). */
const PICTURE_LINE = 'The picture I just pasted is the last scene.';
/** Said when only the earlier words came through. */
const WORDS_LINE = 'The last scene was:';

/** Characters that end a sentence, so a cut never keeps a stray stop. */
const TRAILING_STOPS = /[\s.,;:!?]+$/;

/**
 * One field on one tidy line: control and invisible format characters become
 * spaces, runs of spaces collapse, the ends are trimmed, and an inner quote
 * becomes the plain one so the quotation around the words stays closed.
 * @param {unknown} value
 * @returns {string}
 */
function oneLine(value) {
  if (typeof value !== 'string') return '';
  let spaced = '';
  for (const character of value) {
    const code = character.codePointAt(0);
    spaced += code < 32 || (code >= 127 && code < 160) ? ' ' : character;
  }
  return spaced
    .replace(/\p{Cf}/gu, ' ')
    .replace(/"/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The earlier words, at most MAX_PREVIOUS long, cut at a space near the end
 * when there is one, so the quotation never stops mid-word.
 * @param {unknown} previousWords
 * @returns {string}
 */
function quotedWords(previousWords) {
  const line = oneLine(previousWords);
  if (line.length <= MAX_PREVIOUS) return line;
  const cut = line.slice(0, MAX_PREVIOUS);
  const space = cut.lastIndexOf(' ');
  const kept = space > MAX_PREVIOUS / 2 ? cut.slice(0, space) : cut;
  return kept.replace(TRAILING_STOPS, '');
}

/**
 * One word from a fixed table, or '' when the key is not one of its own (so an
 * unknown pick, or 'constructor', adds nothing).
 * @param {object} table
 * @param {unknown} key
 * @returns {string}
 */
function tableWord(table, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : '';
}

/**
 * The continuity sentences for a scene/panel request.
 * - hasPicture && previousWords: says the pasted picture is the last scene,
 *   quotes previousWords (cut to MAX_PREVIOUS, made one line), then the choice line.
 * - hasPicture && !previousWords: MATCH_LINE, then the choice line.
 * - !hasPicture && previousWords: the quoted words and the choice line only.
 * - neither: ''.
 * Choice lines: moment = same place, same things, same light, a moment later;
 * newTime = same place and things, a new time or weather; newPlace = a new
 * place in the same art style, colours and light.
 * @param {{ choice?: ContinueChoice, previousWords?: string | null, hasPicture?: boolean }} input
 *   an unknown choice is treated as DEFAULT_CHOICE
 * @returns {string} one line, trimmed, never contains a newline
 */
export function continuationLines(input) {
  const safe = input && typeof input === 'object' ? input : {};
  const hasPicture = safe.hasPicture === true;
  const words = quotedWords(safe.previousWords);
  // Nothing came through, so there is nothing to continue from.
  if (!hasPicture && !words) return '';

  const said = [];
  if (hasPicture) said.push(words ? `${PICTURE_LINE} It was: "${words}".` : MATCH_LINE);
  else said.push(`${WORDS_LINE} "${words}".`);
  const choice = tableWord(CHOICE_LINES, safe.choice) ? safe.choice : DEFAULT_CHOICE;
  said.push(tableWord(CHOICE_LINES, choice));

  // Every piece is already one line and trimmed, so the sentence is too.
  return said.join(' ');
}

/**
 * The comic's look as one sentence: "Keep this comic's look: <STYLE_WORDS[style]>."
 * followed by " <LIGHTS[light]>" unless options.skipLight (used for 'newTime').
 * @param {ArtLook | null | undefined} look
 * @param {{ skipLight?: boolean }} [options]
 * @returns {string} '' when look is empty or holds no known key
 */
export function lookLine(look, options) {
  const safe = look && typeof look === 'object' ? look : {};
  const styleWords = tableWord(STYLE_WORDS, safe.style);
  const lightWords = options && options.skipLight ? '' : tableWord(LIGHTS, safe.light);
  const parts = [];
  if (styleWords) parts.push(`${styleWords}.`);
  if (lightWords) parts.push(lightWords);
  if (!parts.length) return '';
  return `Keep this comic's look: ${parts.join(' ')}`;
}

/**
 * The next camera after the last scene's, walking CAMERA_ORDER and wrapping.
 * @param {string | null | undefined} last a CAMERAS key or nothing
 * @returns {'far' | 'eye' | 'close' | 'above'} 'far' when last is unknown
 */
export function nextCamera(last) {
  const at = CAMERA_ORDER.indexOf(typeof last === 'string' ? last : '');
  if (at === -1) return 'far';
  return CAMERA_ORDER[(at + 1) % CAMERA_ORDER.length];
}
