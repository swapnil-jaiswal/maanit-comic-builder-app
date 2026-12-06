/**
 * The words "🤖 Make with ChatGPT" gives a child to paste into ChatGPT
 * (plan B2, B3, B6): one plain English sentence or two, built from pickers.
 *
 * Pure, with no DOM and no browser APIs, so test/packages/mychars-prompt.test.js
 * can check it in a node environment. Nothing here sends anything anywhere:
 * the app has no key, no account and no network call.
 */

/** A pose a picture character can be asked for. */
export const POSES = ['standing', 'waving', 'running', 'jumping', 'sitting', 'pointing', 'surprised', 'laughing'];

/** A drawing style ChatGPT understands. (No robot style: that is a character, not a style.) */
export const STYLES = ['cartoon', 'comic book', 'cute', 'pixel art'];

/** The longest a single field may be, in characters. */
export const MAX_PROMPT_FIELD = 60;

/** The style used when none is picked. */
export const DEFAULT_STYLE = 'cartoon';

/** The pose used when none is picked. */
export const DEFAULT_PROMPT_POSE = 'standing';

/** The closed line every picture prompt ends with, so the picture imports cleanly. */
const CLEAN_END = 'Plain white background, no shadow, no text, no other objects.';
const FLAT_STYLE = 'Bright flat colours, clear dark outline.';

/** Where the child pastes the words. */
export const CHATGPT_URL = 'https://chatgpt.com/';

/** What to tell the child when the browser will not copy. */
export const COPY_MESSAGE = 'Copy the words in the box yourself.';

/** What to tell the child after the words were copied and the tab opened. */
export const STEPS_LINE = '1. Paste the words in ChatGPT. 2. Download the picture. '
  + '3. Come back and press ➕ New character from a picture.';

/**
 * One field, made safe to put in a sentence: control characters (newlines,
 * tabs, the odd invisible one) become single spaces, runs of spaces collapse,
 * the ends are trimmed, and the result is capped at MAX_PROMPT_FIELD.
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
  const clean = text.replace(/\s+/g, ' ').trim();
  // The cap is on what is shown, so trim again after cutting a trailing space.
  return clean.slice(0, MAX_PROMPT_FIELD).trim();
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
 * so the sentence never reads ", wearing ." or holds a double space.
 * @param {{ who?: string, clothes?: string, colours?: string, pose?: string, style?: string }} [choices]
 * @returns {string}
 */
export function buildPrompt({ who, clothes, colours, pose, style } = {}) {
  const cleanWho = field(who);
  const cleanClothes = field(clothes);
  const cleanColours = field(colours);
  const cleanPose = field(pose);
  const cleanStyle = listed(STYLES, style) || DEFAULT_STYLE;

  let head = `A ${cleanStyle} character for a kids' comic`;
  if (cleanWho) head += `: ${cleanWho}`;
  const extras = [];
  if (cleanClothes) extras.push(`wearing ${cleanClothes}`);
  if (cleanColours) extras.push(`main colours ${cleanColours}`);
  if (extras.length) head += `, ${extras.join(', ')}`;

  const body = cleanPose ? `Full body, ${cleanPose}, facing the viewer.` : 'Full body, facing the viewer.';
  return `${head}. ${body} ${CLEAN_END} ${FLAT_STYLE}`;
}

/**
 * The prompt for one more pose of the character the chat already knows: it
 * keeps the look and the colours, and only the pose changes.
 * @param {string} [pose] the pose to ask for (a pose name, or any short words)
 * @returns {string}
 */
export function buildPosePrompt(pose) {
  const cleanPose = field(pose) || DEFAULT_PROMPT_POSE;
  return `Same character as before, same look and colours, now ${cleanPose}. `
    + 'Full body, plain white background, no shadow, no text.';
}
