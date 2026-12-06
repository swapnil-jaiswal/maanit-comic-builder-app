/**
 * Prompts for the AI picture panel (plan B6): built from three pickers plus a
 * short optional text field, so a child never types a sentence into the
 * picture service.
 *
 * Plan B6 forbids sending names, school details and photos of children. There
 * is no camera or file input here at all, and checkExtra() refuses text that
 * looks like a name, a number, an email address or a web link, and the word
 * "school". The Worker repeats these checks on its side.
 */

import { findBlockedReason } from './blocklist.js';

/** One choice per picker, worded so a six-year-old can read it. */
export const WHO = Object.freeze([
  'a robot',
  'a dragon',
  'a cat',
  'a dog',
  'a superhero',
  'a wizard',
  'an alien',
  'nobody (just the place)',
]);

/** Eight places. No school, so a prompt cannot place a class there. */
export const PLACE = Object.freeze([
  'a forest',
  'a city street',
  'space',
  'a beach',
  'a castle',
  'a jungle',
  'under the sea',
  'a mountain top',
]);

/** The mood changes the light and the weather, not the character. */
export const MOOD = Object.freeze(['sunny', 'spooky', 'snowy', 'at night', 'rainy', 'magical']);

/**
 * The house style on the end of every prompt. FLUX.1 schnell has no negative
 * prompt, so this only asks for things to include: no "no text, no words".
 * Identical to STYLE_SUFFIX in worker/src/index.js.
 */
export const STYLE_SUFFIX =
  ", children's comic book illustration, bright colours, friendly, nothing scary";

/** The optional text field holds at most this much. */
export const MAX_EXTRA = 60;

/** The "nobody" choice, which the prompt words differently. */
export const NOBODY = 'nobody (just the place)';

/** How each mood reads inside a prompt. */
const MOOD_WORDS = Object.freeze({
  sunny: 'bright sunshine',
  spooky: 'a spooky mood but nothing scary',
  snowy: 'snow on the ground',
  'at night': 'at night with a dark sky',
  rainy: 'rain falling',
  magical: 'sparkles and magic',
});

/**
 * @param {readonly string[]} list
 * @param {unknown} value
 * @param {string} field
 * @returns {string}
 */
function pick(list, value, field) {
  if (typeof value !== 'string' || !list.includes(value)) {
    throw new Error(`Choose a ${field} from the list.`);
  }
  return value;
}

/**
 * The prompt sent to the Worker, for the "This will be sent:" line. It must
 * read exactly like the prompt the Worker builds (worker/src/index.js
 * buildPrompt; a unit test compares every combination).
 * @param {{ who?: string, place?: string, mood?: string, extra?: string }} choices
 * @returns {string}
 */
export function buildPrompt({ who, place, mood, extra = '' } = {}) {
  const person = pick(WHO, who, 'who');
  const where = pick(PLACE, place, 'place');
  const weather = MOOD_WORDS[pick(MOOD, mood, 'mood')];
  const subject = person === NOBODY ? `just ${where}, with nobody in it` : `${person} in ${where}`;
  let prompt =
    `A bright, friendly comic-book drawing of ${subject}, ${weather}, ` +
    'simple shapes, flat bold colours, thick outlines';
  prompt += STYLE_SUFFIX;
  const said = clean(extra);
  if (said) prompt += `. Also: ${said}`;
  return `${prompt}.`;
}

/**
 * The body sent to the Worker: indexes into its lists, plus the optional text
 * and seed. The Worker never accepts a ready-made prompt.
 * @param {{ who?: string, place?: string, mood?: string, extra?: string, seed?: number }} choices
 * @returns {{ who: number, place: number, mood: number, extra?: string, seed?: number }}
 */
export function requestBody({ who, place, mood, extra = '', seed } = {}) {
  const body = {
    who: WHO.indexOf(pick(WHO, who, 'who')),
    place: PLACE.indexOf(pick(PLACE, place, 'place')),
    mood: MOOD.indexOf(pick(MOOD, mood, 'mood')),
  };
  const said = clean(extra);
  if (said) body.extra = said;
  if (typeof seed === 'number' && Number.isInteger(seed)) body.seed = seed;
  return body;
}

/** Trim and squash the runs of spaces a child leaves behind. */
function clean(value) {
  return String(value === undefined || value === null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ');
}

/** @param {string} text */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Words that are almost certainly a real name, longest first so "Ann Marie"
 * is matched before "Ann".
 * @param {unknown} characterNames
 * @returns {string[]}
 */
function tidyNames(characterNames) {
  const list = Array.isArray(characterNames) ? characterNames : [];
  const seen = new Set();
  for (const item of list) {
    const name = clean(item).toLowerCase();
    if (name.length >= 2 && name.length <= MAX_EXTRA) seen.add(name);
  }
  return [...seen].sort((a, b) => b.length - a.length);
}

/**
 * Check the free text before anything is sent. It refuses anything that could
 * carry a personal detail out of the house (plan B6, plan B11).
 * @param {string} text
 * @param {string[]} [characterNames] the comic's characters, so real names are
 *   not typed into a prompt even though the child sees them in the app
 * @returns {{ ok: true, text: string } | { ok: false, reason: string }}
 */
export function checkExtra(text, characterNames = []) {
  const said = clean(text);
  if (!said) return { ok: true, text: '' };
  if (said.length > MAX_EXTRA) {
    return { ok: false, reason: `Please keep it short — up to ${MAX_EXTRA} letters.` };
  }
  if (/[0-9]{4,}/.test(said)) {
    return { ok: false, reason: 'Please leave out long numbers.' };
  }
  if (said.includes('@')) {
    return { ok: false, reason: 'Please leave out the @ sign.' };
  }
  if (/https?:|www\./i.test(said)) {
    return { ok: false, reason: 'Please leave out web links.' };
  }
  if (/school/i.test(said)) {
    return { ok: false, reason: 'Please do not say “school”. Try “a big building” or “a park” instead.' };
  }
  const blocked = findBlockedReason(said);
  if (blocked) {
    return {
      ok: false,
      reason:
        blocked === 'word'
          ? "Let's try different words."
          : 'Please leave out names, numbers and addresses.',
    };
  }
  const lower = said.toLowerCase();
  for (const name of tidyNames(characterNames)) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(name)}([^a-z0-9]|$)`);
    if (pattern.test(lower)) {
      return { ok: false, reason: 'That looks like a real name. Try “a friend” or “my hero” instead.' };
    }
  }
  return { ok: true, text: said };
}

/**
 * Every character name in the comic, for checkExtra(). Reads a comic, so the
 * caller keeps no copy of its own (docs/FORMAT.md, section 2a).
 * @param {object | null | undefined} comic
 * @returns {string[]}
 */
export function characterNamesOf(comic) {
  if (!comic || !Array.isArray(comic.characters)) return [];
  return comic.characters.map((c) => (c && typeof c.name === 'string' ? c.name : '')).filter(Boolean);
}
