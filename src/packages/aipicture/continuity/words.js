/**
 * The words that carry one scene on to the next (owner: C2). Pure, no DOM.
 * request.js (also C2) uses these inside buildRequest.
 *
 * The tables the look line quotes (STYLE_WORDS, LIGHTS) live in request.js, the
 * file that puts them in every request, so the two never drift apart. The
 * import runs the other way too, which is safe: neither file reads the other's
 * values while its own module is still being set up, only inside a function.
 */

import { LIGHTS, SAFETY_LINE, STYLE_WORDS } from '../request.js';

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
 * Where a scene or panel request stops being boilerplate and starts saying
 * what to draw. The last one in the text is the request's own, because an
 * older scene quoted inside it sits earlier.
 */
const OPENER = /Please draw (?:a background for a kids' comic|one panel of a kids' comic with made-up characters \(not real people\)): /g;

/** Where the child's own words end and the request's fixed tail begins. */
const TAIL_MARKERS = Object.freeze([
  '. Style:',
  ' Style:',
  ' Shape:',
  'Do not draw any words',
  'No letters or numbers anywhere',
  'Friendly and right for children.',
  'Make it look 3D',
  'Show the whole thing',
  'Plain white background',
]);

/**
 * What a stored request actually asked for: the words after the last
 * "Please draw …", without the fixed tail (style, light, size, no words).
 * A continuation quotes this, so quoting a request once per scene never
 * drags the requests before it along, and always reaches the newest place.
 * Text that is not a request comes back unchanged.
 * @param {string} line one tidy line
 * @returns {string}
 */
function askedOnly(line) {
  if (!line) return '';
  let rest = line;
  if (rest.indexOf(SAFETY_LINE) === 0) rest = rest.slice(SAFETY_LINE.length).trim();
  // matchAll walks a copy of OPENER, so the shared /g/ regex never carries a
  // lastIndex from one call to the next.
  let cut = -1;
  for (const found of rest.matchAll(OPENER)) cut = found.index + found[0].length;
  if (cut === -1) return rest;
  const said = rest.slice(cut);
  let end = said.length;
  for (const marker of TAIL_MARKERS) {
    const at = said.indexOf(marker);
    if (at !== -1 && at < end) end = at;
  }
  const kept = said.slice(0, end).replace(TRAILING_STOPS, '');
  // A request with nothing after the opener is no better than the whole line.
  return kept || rest;
}

/**
 * One scene's plain description, at most `cap` long (never more than
 * MAX_PREVIOUS), cut at a space near the end when there is one, so the
 * quotation never stops mid-word.
 * @param {unknown} previousWords the earlier scene's words
 * @param {number} [max] the room the sentence has for the quote
 * @returns {string}
 */
function quotedWords(previousWords, max) {
  const cap = Number.isFinite(max) && max >= 0 ? Math.min(max, MAX_PREVIOUS) : MAX_PREVIOUS;
  if (cap < 1) return '';
  const line = oneLine(askedOnly(oneLine(previousWords)));
  if (line.length <= cap) return line;
  const cut = line.slice(0, cap);
  const space = cut.lastIndexOf(' ');
  const kept = space > cap / 2 ? cut.slice(0, space) : cut;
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
 * @param {{ maxWords?: number }} [options] maxWords shrinks the quote to the
 *   room the whole request has left, so the child's own words are never lost
 * @returns {string} one line, trimmed, never contains a newline
 */
export function continuationLines(input, options) {
  const safe = input && typeof input === 'object' ? input : {};
  const hasPicture = safe.hasPicture === true;
  const words = quotedWords(safe.previousWords, options && typeof options === 'object' ? options.maxWords : undefined);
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
