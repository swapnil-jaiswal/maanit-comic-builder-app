/**
 * The words "🤖 Make with ChatGPT" gives a child to paste into ChatGPT
 * (plan B2, B3, B6): one plain English sentence or two, built from pickers.
 *
 * Pure, with no DOM and no browser APIs, so test/packages/mychars-prompt.test.js
 * can check it in a node environment. Nothing here sends anything anywhere:
 * the app has no key, no account and no network call.
 */

import { CHATGPT_HOME } from '../../format/chatgpt.js';

/** A pose a picture character can be asked for. */
export const POSES = [
  'standing', 'waving', 'running', 'jumping', 'sitting', 'pointing', 'surprised', 'laughing',
  'seen from the side', 'from behind',
];

/** A drawing style ChatGPT understands. (No robot style: that is a character, not a style.) */
export const STYLES = ['cartoon', 'comic book', 'cute', 'pixel art'];

/** The longest a single field may be, in characters. */
export const MAX_PROMPT_FIELD = 60;

/** The style a caller falls back to when it wants one (a picked style we do not know; scene and panel requests). */
export const DEFAULT_STYLE = 'cartoon';

/** The pose used when none is picked. */
export const DEFAULT_PROMPT_POSE = 'standing';

/** The closed line every picture prompt ends with, so the picture imports cleanly. */
const CLEAN_END = 'Plain white background, no shadow, no text, no other objects.';
const FLAT_STYLE = 'Bright flat colours, clear dark outline.';
/** The safety sentence every request type carries (plan section 8, review 8). */
export const MADE_UP_NAMES = 'All names are made-up comic characters, not real or famous people.';

/** Where the child pastes the words. */
export const CHATGPT_URL = CHATGPT_HOME;

/** What to tell the child when the browser would not copy, even the old way. */
export const COPY_MESSAGE = 'Press Ctrl+C to copy the words, then open ChatGPT.';

/** What the child does after the words were copied, one line each. */
export const STEPS = [
  'Paste the words in ChatGPT.',
  'Right-click the picture → Copy image.',
  'Come back here and press Ctrl+V.',
];

/**
 * One field, made safe to put in a sentence: control characters (newlines,
 * tabs, the odd invisible one) become single spaces, runs of spaces collapse,
 * the ends are trimmed, a stop at the end is dropped (the sentence supplies
 * its own), and the result is capped at MAX_PROMPT_FIELD.
 * @param {unknown} value
 * @returns {string}
 */
function field(value) {
  if (typeof value !== 'string') return '';
  let text = '';
  for (const character of value) {
    const code = character.codePointAt(0);
    // Control characters and DEL: a prompt is one line, and a stray NUL or
    // newline in the middle of a word would read oddly to ChatGPT.
    if (code < 32 || (code >= 127 && code < 160)) text += ' ';
    else text += character;
  }
  // Format characters (a zero-width space, a soft hyphen, an invisible
  // direction mark) are not whitespace to \s, so they are turned into spaces
  // first: in the words they would look like a broken or joined-up word.
  const spaced = text.replace(/\p{Cf}/gu, ' ');
  const clean = spaced.replace(/\s+/g, ' ').trim().replace(/[\s.,;:!?]+$/, '');
  // The cap is on what is shown, so take off anything the cut left at the end.
  return clean.slice(0, MAX_PROMPT_FIELD).replace(/[\s.,;:!?]+$/, '');
}

/** One of the listed values, matched loosely, else ''. @param {string[]} list @param {unknown} value */
function listed(list, value) {
  if (typeof value !== 'string') return '';
  const wanted = value.replace(/\s+/g, ' ').trim().toLowerCase();
  return list.find((item) => item === wanted) || '';
}

/**
 * The prompt for a new character: who it is, what it wears, its colours, what
 * it is doing and the style to draw it in. Empty fields are left out cleanly,
 * so the sentence never reads ", wearing ." or holds a double space. A style
 * given as an empty string is left out too (none is forced); a style that is
 * missing, or given but not in STYLES, still falls back to DEFAULT_STYLE.
 * @param {{ who?: string, clothes?: string, colours?: string, pose?: string, style?: string }} [choices]
 * @returns {string}
 */
export function buildPrompt({ who, clothes, colours, pose, style } = {}) {
  const cleanWho = field(who);
  const cleanClothes = field(clothes);
  const cleanColours = field(colours);
  const cleanPose = field(pose);
  // A style left out of the call (undefined) keeps DEFAULT_STYLE, as every
  // older caller expects. A style that is given but empty ("Choose…") is left out.
  const asked = typeof style === 'string' ? field(style) : null;
  const cleanStyle = asked === null ? DEFAULT_STYLE : asked ? listed(STYLES, style) || DEFAULT_STYLE : '';

  let head = `A made-up ${cleanStyle ? `${cleanStyle} ` : ''}character for a kids' comic (not a real person)`;
  if (cleanWho) head += `: ${cleanWho}`;
  const extras = [];
  if (cleanClothes) extras.push(`wearing ${cleanClothes}`);
  if (cleanColours) extras.push(`main colours ${cleanColours}`);
  if (extras.length) head += `, ${extras.join(', ')}`;

  const body = cleanPose ? `Full body, ${cleanPose}, facing the viewer.` : 'Full body, facing the viewer.';
  return `${head}. ${body} ${CLEAN_END} ${FLAT_STYLE} ${MADE_UP_NAMES}`;
}

/**
 * The prompt for one more pose of the character the chat already knows: it
 * keeps the look and the colours, and only the pose changes.
 * @param {string} [pose] the pose to ask for (a pose name, or any short words)
 * @returns {string}
 */
export function buildPosePrompt(pose) {
  // "standing 2" is a name the dialog made up so two poses can both be
  // standing; the number means nothing to ChatGPT, so it comes off.
  const named = field(pose).replace(/(^|\s)\d+$/, '').trim();
  const cleanPose = named || DEFAULT_PROMPT_POSE;
  return `Same character as before, same look and colours, now ${cleanPose}. `
    + 'Full body, plain white background, no shadow, no text.';
}

/**
 * Where a copied pose prompt goes: the chat the character was made in, so the
 * picture ChatGPT draws keeps the same look.
 * @param {string} name the character's name
 * @returns {string}
 */
export function buildPoseNotice(name) {
  const cleanName = field(name) || 'your character';
  return `Paste this in the same ChatGPT chat where you made ${cleanName}. `
    + `If you can't find it, start a new chat and attach the picture of ${cleanName} first.`;
}
