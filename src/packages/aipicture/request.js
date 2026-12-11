/**
 * The words "✨ Make with ChatGPT" gives a child to paste into ChatGPT: one
 * request for a background, a whole panel, a character or an object.
 *
 * Pure, with no DOM, no Fabric.js, no browser APIs and no network, so
 * test/packages/aipicture-request.test.js can check every string in a node
 * environment. The one import is the My characters prompt, which the
 * "a character" request reuses unchanged. Nothing here sends anything
 * anywhere: the app has no key, no account and makes no call.
 *
 * @typedef {object} RequestShape
 * @property {string} shape  'square', 'wide' or 'tall'
 * @property {string} ratio  '16:9' and friends, or '' when no name fits
 * @property {number} width  the size to ask for, long side 1600
 * @property {number} height
 * @property {string} text   the sentence piece, e.g. 'wide 16:9 picture, 1600 x 900'
 *
 * @typedef {object} RequestStory
 * @property {string} narration
 * @property {string[]} captions
 * @property {{ speaker: string, text: string }[]} dialogue
 * @property {string[]} speech
 * @property {{ id: string, name: string, looks: string }[]} characters
 */

import { MADE_UP_NAMES, buildPrompt } from '../mychars/prompt.js';
import { MAX_PREVIOUS, continuationLines, lookLine } from './continuity/words.js';

/** The longest "what to draw" a child may type. */
export const MAX_WHAT = 200;

/** The longest a character name may be in a request. */
export const MAX_NAME = 24;

/** The longest one piece of story (a caption, a line) may be. */
export const MAX_STORY_PIECE = 120;

/** The longest the whole story part may be. */
export const MAX_STORY = 600;

/** The longest the whole request may be, which ChatGPT reads comfortably. */
export const MAX_REQUEST = 1500;

/** How many characters go in one panel request. */
export const MAX_CHARACTERS = 6;

/** The style used when the comic has none worth copying. */
export const DEFAULT_STYLE = 'cartoon';

/** The things a child can ask for: one sticker joins the flat pictures. */
export const MODES = Object.freeze(['scene', 'panel', 'character', 'object', 'sticker']);

/** What to add after the size, because ChatGPT rarely hits it exactly. */
export const CLOSEST = 'or the closest size you can';

/** The one size a sticker is asked for: square, and big enough to trim well. */
export const STICKER_SHAPE = 'square 1024 x 1024';

/**
 * The first line of every "✨ Make with ChatGPT" request: what the picture is
 * for, and the one safety sentence a child's words must never take away.
 */
export const SAFETY_LINE = `A picture for a children's comic. ${MADE_UP_NAMES}`;

/** The sentence every request ends with. */
export const FRIENDLY_LINE = 'Friendly and right for children.';

/** The sentence the flat pictures end with, so the app adds the words itself. */
export const NO_WORDS_LINE = 'Do not draw any words or speech bubbles.';

/** The long side every picture is asked for, matching LIMITS.maxImageSide. */
const LONG_SIDE = 1600;

/**
 * The realism sentence each kind of flat picture asks for, so the picture has
 * real depth, real-looking materials and a believable light. Fixed, and always
 * in the tail, so a long story can never cut it away.
 *
 * Each sentence is built from the clauses below, and a clause the child's own
 * pick replaces is dropped: a picked light drops the mode's own light clause
 * and a picked camera its own camera clause, so a request never holds two
 * lights or two cameras that disagree.
 * @type {Object<string, { key: string, words: string }[]>}
 */
const REALISM_CLAUSES = Object.freeze({
  scene: Object.freeze([
    Object.freeze({ key: 'light', words: 'Soft natural light from one side' }),
    Object.freeze({ key: 'depth', words: 'clear depth with a near, middle and far part, real-looking materials (wood grain, stone, grass)' }),
    Object.freeze({ key: 'camera', words: 'eye-level camera' }),
  ]),
  panel: Object.freeze([
    Object.freeze({ key: 'camera', words: 'Camera a little above eye level' }),
    Object.freeze({ key: 'light', words: 'characters lit by the same light' }),
    Object.freeze({ key: 'depth', words: 'clear depth with a near, middle and far part, real-looking materials' }),
  ]),
  // A sticker has one fixed look of its own: it is the app's own 🧸 3D pack
  // (flat cel shading, a shine spot, a thin outline), not a place, so it has no
  // light or camera picker to replace anything.
  sticker: Object.freeze([
    Object.freeze({ key: 'look', words: 'friendly cartoon 3D look with flat cel shading: one darker flat shape toward the bottom right, one lighter flat shape toward the top left and a small white shine spot, a thin dark outline, bright plain colours, no gradients and no soft blur, like a drawn toy sticker figure' }),
  ]),
});

/** The object request's one fixed realism sentence: an object has no pickers. */
const OBJECT_REALISM = 'Studio light from the top left, soft shadow under it, real material texture, three-quarter view.';

/**
 * The realism sentence of a mode, with the clauses a pick replaces left out.
 * The first clause kept opens the sentence, so it is capitalised.
 * @param {string} mode 'scene', 'panel' or 'object'
 * @param {{ light?: boolean, camera?: boolean }} [drop] what a pick replaces
 * @returns {string}
 */
export function realismSentence(mode, drop) {
  if (mode === 'object') return OBJECT_REALISM;
  const clauses = REALISM_CLAUSES[mode] || REALISM_CLAUSES.scene;
  const skipped = drop || {};
  const kept = clauses.filter((part) => !skipped[part.key]).map((part) => part.words);
  const text = kept.map((words, index) => (index === 0 ? words.charAt(0).toUpperCase() + words.slice(1) : words));
  return `${text.join(', ')}.`;
}

/** The realism words with nothing picked. */
export const REALISM_WORDS = Object.freeze({
  scene: realismSentence('scene'),
  panel: realismSentence('panel'),
  object: OBJECT_REALISM,
});

/** The same words with the camera clause left out, for a picked camera. */
export const REALISM_WORDS_NO_CAMERA = Object.freeze({
  scene: realismSentence('scene', { camera: true }),
  panel: realismSentence('panel', { camera: true }),
  object: OBJECT_REALISM,
});

/** The fixed words for the light picker, in the order the dialog shows them. */
export const LIGHTS = Object.freeze({
  day: 'Daylight, a soft sun from above.',
  sunset: 'Sunset light, a warm orange glow and long shadows.',
  night: 'Night light, deep blue moonlight and dark shadows.',
  cave: 'Cave light, a warm glow from a fire inside the cave.',
});

/** The fixed words for the camera picker, in the order the dialog shows them. */
export const CAMERAS = Object.freeze({
  eye: 'Camera at eye level, looking straight ahead.',
  above: 'Camera from above, looking a little down at the action.',
  close: 'Camera close up, a big near view of the action.',
  far: 'Camera far away, a wide view from far back.',
});

/** The style words, for the flat backgrounds and panels. */
export const STYLE_WORDS = Object.freeze({
  cartoon: 'bright cartoon, round friendly shapes, flat colours, clear dark outline',
  modern: 'modern flat cartoon, clean simple shapes, flat colours, one dark outline',
  blocky: 'blocky cartoon, square heads and boxy bodies, flat colours, dark outline',
  blockworld: 'block world built from cubes like a building-block game, original design, detailed textures on each cube, soft realistic light',
});

/** The style words for objects, which are shaded, so no "flat colours". */
export const OBJECT_STYLE_WORDS = Object.freeze({
  cartoon: 'bright cartoon, round friendly shapes, clear dark outline',
  modern: 'modern cartoon, clean simple shapes, one dark outline',
  blocky: 'blocky cartoon, square boxy shapes, dark outline',
  blockworld: 'block world, built from cubes like a building-block game, original design, detailed textures on each cube, soft realistic light',
});

/** Plain colour names to describe clothes with, in the order a tie is broken. */
const COLOUR_NAMES = Object.freeze([
  ['black', '#000000'],
  ['white', '#ffffff'],
  ['grey', '#808080'],
  ['red', '#e53935'],
  ['orange', '#fb8c00'],
  ['yellow', '#fdd835'],
  ['green', '#43a047'],
  ['blue', '#1e88e5'],
  ['light blue', '#81d4fa'],
  ['purple', '#8e24aa'],
  ['pink', '#f48fb1'],
  ['brown', '#6d4c41'],
]);

/** The slots of a character, in the order they are described. */
const LOOK_SLOTS = Object.freeze(['head', 'hair-front', 'body', 'shirt', 'legs', 'bottoms', 'shoes', 'accessory', 'glasses']);

/** The items that have a hand-written description, keyed by the item id. */
const ITEM_WORDS = Object.freeze({
  'head-hair': 'short hair',
  'head-helmet': 'a helmet',
  'head-square': '',
  'body-hoodie': 'hoodie',
  'body-shirt': 'shirt',
  'body-armour': 'armour',
  'legs-pants': 'trousers',
  'legs-shorts': 'shorts',
  'acc-cap': 'cap',
  'acc-headphones': 'headphones',
  'acc-none': '',
});

/** Which colour of the character each slot wears (skin is never described). */
const COLOUR_KEY = Object.freeze({
  head: 'hair',
  'hair-front': 'hair',
  body: 'shirt',
  shirt: 'shirt',
  legs: 'pants',
  bottoms: 'pants',
  shoes: 'shoes',
  accessory: 'hat',
});

/** The object kinds the child can pick, in the order the dialog shows them. */
export const OBJECT_KINDS = Object.freeze([
  Object.freeze({ id: 'cave', label: '⛰️ Cave', words: 'cave', example: 'a mysterious cave entrance in a rocky hill' }),
  Object.freeze({ id: 'building', label: '🏠 House or building', words: 'house or building', example: 'a cosy little house with a red roof' }),
  Object.freeze({ id: 'nature', label: '🌳 Tree or nature', words: 'tree, plant or rock', example: 'a big old oak tree' }),
  Object.freeze({ id: 'vehicle', label: '🚗 Vehicle', words: 'vehicle', example: 'a fast red race car' }),
  Object.freeze({ id: 'animal', label: '🐾 Animal', words: 'animal', example: 'a friendly puppy' }),
  Object.freeze({ id: 'tool', label: '⚔️ Weapon or tool', words: 'cartoon weapon or tool (toy-like, no blood)', example: 'a shiny cartoon sword' }),
  Object.freeze({ id: 'food', label: '🍕 Food', words: 'food', example: 'a big slice of pizza' }),
  Object.freeze({ id: 'other', label: '💎 Other world item', words: 'world item (like a portal, a treasure chest or a crystal)', example: 'a glowing magic portal' }),
]);

/** What the child does after copying, one line each, per mode. */
export const STEPS_FOR = Object.freeze({
  scene: Object.freeze([
    'Paste the words in ChatGPT.',
    'When the picture is ready, right-click it and choose Copy image (or download it).',
    'Come back here and press Ctrl+V. The picture goes into the panel you chose.',
  ]),
  panel: Object.freeze([
    'Paste the words in ChatGPT.',
    'When the picture is ready, right-click it and choose Copy image (or download it).',
    'Come back here and press Ctrl+V. The picture goes into the panel you chose.',
  ]),
  character: Object.freeze([
    'Paste the words in ChatGPT.',
    'Right-click the picture → Copy image.',
    'Come back here, open 🧺 My stuff and press ➕ New character from a picture.',
  ]),
  object: Object.freeze([
    'Paste the words in ChatGPT.',
    'Right-click the picture → Copy image.',
    'Come back here, open 🧺 My stuff → 📦 Objects and press ➕ New object from a picture.',
  ]),
  sticker: Object.freeze([
    'Paste the words in ChatGPT.',
    'When the picture is ready, save it to your computer (right-click it and choose Save image).',
    'Come back here and press ⭐ Bring in my sticker.',
  ]),
});

/** Characters that end a sentence, so a field never keeps a stray stop. */
const TRAILING_STOPS = /[\s.,;:!?]+$/;

/**
 * One field, made safe to put in a sentence: control and invisible format
 * characters become spaces, runs of spaces collapse, the ends are trimmed, a
 * stop at the end is dropped (the sentence supplies its own), and the result
 * is capped at `max`.
 * @param {unknown} value
 * @param {number} max
 * @returns {string}
 */
export function cleanField(value, max) {
  const tidy = oneLine(value).replace(TRAILING_STOPS, '');
  const cap = Number.isFinite(max) && max >= 0 ? max : tidy.length;
  // The cap is on what is shown, so take off anything the cut left at the end.
  return tidy.slice(0, cap).replace(TRAILING_STOPS, '');
}

/**
 * A field on one tidy line, with its own punctuation kept: a bubble's "Run!"
 * is the child's words, so the story keeps its stop.
 * @param {unknown} value
 * @returns {string}
 */
function oneLine(value) {
  if (typeof value !== 'string') return '';
  let spaced = '';
  for (const character of value) {
    const code = character.codePointAt(0);
    // A request is a few tidy sentences: a stray NUL, tab or newline in the
    // middle of a word would read oddly to ChatGPT.
    if (code < 32 || (code >= 127 && code < 160)) spaced += ' ';
    else spaced += character;
  }
  // Format characters (a zero-width space, a soft hyphen, a direction mark)
  // are not whitespace to \s, so they too become spaces.
  const text = spaced.replace(/\p{Cf}/gu, ' ');
  // A straight quote inside a quote would end it, so it becomes the plain
  // cousin the templates can hold.
  return text.replace(/"/g, "'").replace(/\s+/g, ' ').trim();
}

/**
 * The size to ask ChatGPT for: the long side 1600, the short side in
 * proportion, with the usual names for a shape when it is close enough.
 * @param {number} w the panel or page width, in page units
 * @param {number} h
 * @returns {RequestShape}
 * @throws {TypeError} when either side is not a positive, finite number
 */
export function describeShape(w, h) {
  if (!Number.isFinite(w) || !Number.isFinite(h) || !(w > 0) || !(h > 0)) {
    throw new TypeError('A shape needs a width and a height above zero.');
  }
  const long = Math.max(w, h);
  const short = Math.min(w, h);
  const shortSide = Math.round((LONG_SIDE * short) / long);
  const wide = w > h;
  const width = wide ? LONG_SIDE : shortSide;
  const height = wide ? shortSide : LONG_SIDE;

  const r = long / short;
  let shape = 'square';
  if (!(r - 1 <= 0.03)) shape = wide ? 'wide' : 'tall';

  let ratio = '';
  if (shape === 'square') {
    ratio = '1:1';
  } else {
    for (const [a, b] of [[4, 3], [3, 2], [16, 9], [2, 1], [3, 1]]) {
      if (Math.abs(r - a / b) / (a / b) <= 0.03) {
        ratio = wide ? `${a}:${b}` : `${b}:${a}`;
        break;
      }
    }
  }

  const name = ratio ? `${shape} ${ratio}` : shape;
  return { shape, ratio, width, height, text: `${name} picture, ${width} x ${height}` };
}

/**
 * The style name a character counts as, or '' when it is one we do not copy
 * (a picture character, an older or unknown style).
 * @param {unknown} style
 * @returns {string}
 */
function styleName(style) {
  if (typeof style !== 'string') return '';
  const id = style === 'block-world' ? 'blockworld' : style;
  return Object.prototype.hasOwnProperty.call(STYLE_WORDS, id) ? id : '';
}

/**
 * The styles of the character objects in an ordered object list, in order.
 * @param {unknown} objects
 * @param {unknown} characters
 * @returns {string[]}
 */
function stylesIn(objects, characters) {
  const styles = [];
  if (!Array.isArray(objects)) return styles;
  const list = Array.isArray(characters) ? characters : [];
  for (const object of objects) {
    if (!object || typeof object !== 'object' || object.type !== 'character') continue;
    const character = list.find((item) => item && item.id === object.characterId);
    if (!character) continue;
    const style = styleName(character.style);
    if (style) styles.push(style);
  }
  return styles;
}

/**
 * The most used style of a list, the first one winning a tie.
 * @param {string[]} styles
 * @returns {string}
 */
function mostUsed(styles) {
  let best = '';
  let bestCount = 0;
  let bestAt = Infinity;
  const counts = {};
  styles.forEach((style) => {
    counts[style] = (counts[style] || 0) + 1;
    const count = counts[style];
    const first = styles.indexOf(style);
    if (count > bestCount || (count === bestCount && first < bestAt)) {
      best = style;
      bestCount = count;
      bestAt = first;
    }
  });
  return best;
}

/**
 * The style of the comic's characters: the most used on the page, else the
 * most used in the whole comic, else cartoon. Never throws.
 * @param {object} comic a format v1 comic
 * @param {object} page the page being drawn on
 * @returns {string} a key of STYLE_WORDS
 */
export function styleOf(comic, page) {
  const characters = comic && Array.isArray(comic.characters) ? comic.characters : [];
  const onPage = stylesIn(page && page.objects, characters);
  if (onPage.length) return mostUsed(onPage);

  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  let inComic = [];
  for (const one of pages) {
    if (!one || !Array.isArray(one.objects)) continue;
    inComic = inComic.concat(stylesIn(one.objects, characters));
  }
  if (inComic.length) return mostUsed(inComic);
  return DEFAULT_STYLE;
}

/**
 * The plain name of a colour, or '' when it is not a #rrggbb colour.
 * @param {unknown} hex
 * @returns {string}
 */
export function colourName(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return '';
  const red = parseInt(hex.slice(1, 3), 16);
  const green = parseInt(hex.slice(3, 5), 16);
  const blue = parseInt(hex.slice(5, 7), 16);
  let best = '';
  let bestDistance = Infinity;
  for (const [name, value] of COLOUR_NAMES) {
    const dr = red - parseInt(value.slice(1, 3), 16);
    const dg = green - parseInt(value.slice(3, 5), 16);
    const db = blue - parseInt(value.slice(5, 7), 16);
    const distance = dr * dr + dg * dg + db * db;
    if (distance < bestDistance) {
      best = name;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * What a character looks like in words: hair or helmet, the clothes with their
 * colour names, glasses. Never the skin, never anything private.
 * @param {object} character a format v1 character
 * @returns {string} e.g. 'short hair, blue hoodie, green shorts', or '' when there is nothing to say
 */
export function looksOf(character) {
  if (!character || typeof character !== 'object') return '';
  if (character.style === 'picture') return '';
  const parts = character.parts;
  if (!parts || typeof parts !== 'object') return '';
  const colours = character.colors && typeof character.colors === 'object' ? character.colors : {};

  const words = [];
  for (const slot of LOOK_SLOTS) {
    const ref = parts[slot];
    if (typeof ref !== 'string' || !ref) continue;
    const item = ref.slice(ref.lastIndexOf('/') + 1);
    if (!item) continue;

    let word;
    if (Object.prototype.hasOwnProperty.call(ITEM_WORDS, item)) {
      word = ITEM_WORDS[item];
    } else {
      const prefix = `${slot}-`;
      const bare = item.indexOf(prefix) === 0 ? item.slice(prefix.length) : item;
      const spaced = bare.split('-').join(' ');
      if (!spaced || spaced === 'none') continue;
      if (slot === 'hair-front') word = `${spaced} hair`;
      else if (slot === 'shirt') word = `${spaced} top`;
      else if (slot === 'glasses') word = 'glasses';
      else word = spaced;
    }
    if (!word) continue;

    const key = COLOUR_KEY[slot];
    const colour = key && typeof colours[key] === 'string' ? colourName(colours[key]) : '';
    words.push(colour && word.indexOf('a ') !== 0 ? `${colour} ${word}` : word);
  }
  return words.join(', ');
}

/**
 * The text of a text object, cleaned, or '' when it has none worth keeping.
 * @param {unknown} object
 * @returns {string}
 */
function objectText(object) {
  if (!object || typeof object.text !== 'string') return '';
  return oneLine(object.text).slice(0, MAX_STORY_PIECE);
}

/**
 * True when an object belongs to the panel: it names the panel, or it is
 * unplaced and its centre is inside the panel.
 * @param {object} object
 * @param {object} panel
 * @returns {boolean}
 */
function inPanel(object, panel) {
  if (object.panelId === panel.id && panel.id != null) return true;
  if (object.panelId !== null && object.panelId !== undefined) return false;
  const x = Number(object.x);
  const y = Number(object.y);
  const w = Number(object.w);
  const h = Number(object.h);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) return false;
  const cx = x + w / 2;
  const cy = y + h / 2;
  return cx >= panel.x && cx <= panel.x + panel.w && cy >= panel.y && cy <= panel.y + panel.h;
}

/**
 * The story of a page (or one panel of it) in pieces a request can use: the
 * narration, the captions, the typed dialogue, the bubble text, and every
 * character on the page.
 * @param {object} comic
 * @param {object} page
 * @param {object} [panel] the panel to keep the captions and bubbles of
 * @returns {RequestStory}
 */
export function storyFor(comic, page, panel) {
  const safePage = page && typeof page === 'object' ? page : {};
  const characters = comic && Array.isArray(comic.characters) ? comic.characters : [];
  const objects = Array.isArray(safePage.objects) ? safePage.objects : [];

  const narration = cleanField(safePage.narration, MAX_STORY_PIECE);

  const dialogue = [];
  const lines = Array.isArray(safePage.dialogue) ? safePage.dialogue : [];
  for (const line of lines) {
    if (!line || typeof line !== 'object') continue;
    const text = cleanField(line.text, MAX_STORY_PIECE);
    if (!text) continue;
    dialogue.push({ speaker: cleanField(line.speaker, MAX_NAME), text });
  }

  const captions = [];
  const speech = [];
  for (const object of objects) {
    if (!object || typeof object !== 'object') continue;
    if (panel && !inPanel(object, panel)) continue;
    if (object.type === 'caption') {
      const text = objectText(object);
      if (text) captions.push(text);
    } else if (object.type === 'bubble') {
      const text = objectText(object);
      if (text) speech.push(text);
    }
  }

  const cast = [];
  const seen = [];
  for (const object of objects) {
    if (!object || typeof object !== 'object' || object.type !== 'character') continue;
    if (seen.indexOf(object.characterId) !== -1) continue;
    const character = characters.find((item) => item && item.id === object.characterId);
    if (!character) continue;
    seen.push(object.characterId);
    if (cast.length >= MAX_CHARACTERS) continue;
    cast.push({ id: character.id, name: cleanField(character.name, MAX_NAME), looks: looksOf(character) });
  }

  return { narration, captions, dialogue, speech, characters: cast };
}

/**
 * The story as one sentence piece: narration, captions, spoken lines and
 * bubble text, joined with '; ' and kept to MAX_STORY.
 * @param {RequestStory} [story]
 * @returns {string}
 */
export function storyLine(story) {
  const safe = story && typeof story === 'object' ? story : {};
  const pieces = [];
  // The pieces keep their own stops: the child's "Run!" is part of the words.
  const narration = typeof safe.narration === 'string' ? safe.narration : '';
  if (narration) pieces.push(`narration "${narration}"`);
  const captions = Array.isArray(safe.captions) ? safe.captions : [];
  for (const caption of captions) {
    if (typeof caption === 'string' && caption) pieces.push(`caption "${caption}"`);
  }
  const dialogue = Array.isArray(safe.dialogue) ? safe.dialogue : [];
  for (const line of dialogue) {
    if (!line || typeof line !== 'object') continue;
    const text = typeof line.text === 'string' ? line.text : '';
    if (!text) continue;
    const speaker = typeof line.speaker === 'string' ? line.speaker : '';
    pieces.push(speaker ? `${speaker} says "${text}"` : `someone says "${text}"`);
  }
  const speech = Array.isArray(safe.speech) ? safe.speech : [];
  for (const line of speech) {
    if (typeof line === 'string' && line) pieces.push(`someone says "${line}"`);
  }
  if (!pieces.length) return '';
  return pieces.join('; ').slice(0, MAX_STORY).replace(TRAILING_STOPS, '');
}

/**
 * The object kind with that id, else the "other" kind.
 * @param {unknown} id
 * @returns {{ id: string, label: string, words: string, example: string }}
 */
export function objectKind(id) {
  return OBJECT_KINDS.find((kind) => kind.id === id) || OBJECT_KINDS[OBJECT_KINDS.length - 1];
}

/**
 * The object kind a saved request starts with, so "Change it" opens on the
 * right kind. '' words cannot match, so this never throws.
 * @param {unknown} text
 * @returns {string} a kind id, 'other' when nothing matches
 */
export function objectKindIn(text) {
  const line = typeof text === 'string' ? text : '';
  const match = OBJECT_KINDS.find((kind) => line.indexOf(`Please draw one ${kind.words} for a kids' comic`) !== -1);
  return match ? match.id : 'other';
}

/**
 * The characters line of a panel request: at most MAX_CHARACTERS named
 * characters with their looks, in page order.
 * @param {unknown} characters
 * @returns {string}
 */
function characterList(characters) {
  if (!Array.isArray(characters)) return '';
  const parts = [];
  for (const character of characters) {
    if (parts.length >= MAX_CHARACTERS) break;
    if (!character || typeof character !== 'object') continue;
    const name = cleanField(character.name, MAX_NAME);
    if (!name) continue;
    const looks = typeof character.looks === 'string' ? character.looks : '';
    parts.push(looks ? `${name} (${looks})` : name);
  }
  return parts.join(', ');
}

/**
 * Cut words at a word boundary, never mid-word, and drop a stop or an opening
 * bracket the cut left at the end.
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function fitWords(text, max) {
  if (max <= 0) return '';
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const kept = space > 0 ? cut.slice(0, space) : cut;
  return kept.replace(/[\s.,;:!?(]+$/, '');
}

/**
 * The request: the fixed sentences first, then the child's own parts fitted
 * into whatever room is left, so a cut never takes away "made-up", the size,
 * "no words" or "friendly and right for children".
 *
 * Each `segments` entry is a full piece (". Characters: …", ". The story
 * here: …"), tried in order; the last one that does not fit is shortened at a
 * word boundary and the pieces after it are dropped.
 * @param {string} head
 * @param {string} body the child's "what" words (already capped)
 * @param {string[]} segments
 * @param {string} tail
 * @returns {string}
 */
function fitted(head, body, segments, tail) {
  const room = Math.max(0, MAX_REQUEST - head.length - tail.length);
  let text = body.length > room ? fitWords(body, room) : body;
  let left = room - text.length;
  for (const segment of segments) {
    if (left < 20) break;
    if (segment.length <= left) {
      text += segment;
      left -= segment.length;
      continue;
    }
    let cut = fitWords(segment, left);
    // A story cut inside a quoted line keeps its quote closed.
    const quotes = (cut.match(/"/g) || []).length;
    if (quotes % 2 === 1) cut += '"';
    text += cut;
    break;
  }
  return head + text + tail;
}

/**
 * One word from a fixed table, or '' when the key is not one of its own
 * (so an unknown pick, or 'constructor', adds nothing).
 * @param {object} table
 * @param {unknown} key
 * @returns {string}
 */
function tableWord(table, key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : '';
}

/**
 * The realism sentence of a mode, then the chosen light and camera words.
 * A picked light replaces the mode's own light clause and a picked camera its
 * own camera clause, so the tail never asks for two lights or two cameras.
 * Always part of the tail, so it is never cut and never pushed out.
 * @param {string} mode 'scene', 'panel' or 'object'
 * @param {unknown} light a key of LIGHTS
 * @param {unknown} camera a key of CAMERAS
 * @returns {string}
 */
function lookWords(mode, light, camera) {
  const lightWords = tableWord(LIGHTS, light);
  const cameraWords = tableWord(CAMERAS, camera);
  const realism = realismSentence(mode, { light: Boolean(lightWords), camera: Boolean(cameraWords) });
  const parts = [realism];
  if (lightWords) parts.push(lightWords);
  if (cameraWords) parts.push(cameraWords);
  return parts.join(' ');
}

/**
 * The style key a saved comic look names, or '' when it names no style we know.
 * @param {object | null | undefined} artLook
 * @returns {string}
 */
function lookStyle(artLook) {
  if (!artLook || typeof artLook !== 'object') return '';
  return tableWord(STYLE_WORDS, artLook.style) ? artLook.style : '';
}

/**
 * The sentence that carries the last scene on, then the comic's look, for a
 * scene or a whole panel. '' when there is nothing to carry, so a request
 * without continuity is byte-identical to one from before this existed.
 * @param {object | null | undefined} continuity { choice, previousWords, hasPicture }
 * @param {object | null | undefined} artLook { style, light }
 * @param {number} [room] the characters left once the child's own words, the
 *   story and the fixed tail are in, so nothing of the new description is cut
 * @returns {string} one piece, ready to follow the safety line
 */
export function carryWords(continuity, artLook, room) {
  const asked = continuity && typeof continuity === 'object' ? continuity : null;
  // A new time keeps the place, the things and the style, and asks for a new
  // light, so the saved one would only argue with it.
  const look = lookLine(artLook, { skipLight: Boolean(asked) && asked.choice === 'newTime' });
  const budget = Number.isFinite(room) ? room : MAX_REQUEST;
  if (!asked) {
    // The look is a nicety: it never takes room the child's own words need.
    return look && look.length + 1 <= budget ? look : '';
  }
  const withLook = carrySentence(asked, budget - (look ? look.length + 1 : 0));
  if (withLook) return look ? `${withLook} ${look}` : withLook;
  // The quote had to give way to the look; the scene matters more than the
  // look, so try again with the whole room and let the look go.
  const whole = carrySentence(asked, budget);
  if (whole) return whole;
  // Not even the choice sentence fits whole: keep as much of it as there is
  // room for rather than lose the continuation altogether.
  return carrySentence(asked, budget, { hard: true });
}

/**
 * The continuity sentence, quoting only as much of the earlier scene as fits
 * in `room` characters. The choice sentence is kept even when the quote has to
 * go, because it is the instruction the child asked for.
 * @param {object} asked { choice, previousWords, hasPicture }
 * @param {number} room
 * @param {{ hard?: boolean }} [options] hard: when it cannot settle, cut to the room
 * @returns {string} '' when not even the choice sentence fits (unless hard)
 */
export function carrySentence(asked, room, { hard = false } = {}) {
  if (!(room > 0)) return '';
  for (let step = 0; step <= MAX_REQUEST; step += 1) {
    const maxWords = Math.max(0, Math.min(MAX_PREVIOUS, room - step));
    const text = continuationLines(asked, { maxWords });
    if (text.length <= room) return text;
    if (maxWords === 0) break;
    // Shrink by exactly what overflowed: each pass takes a real bite, so this
    // settles in a handful of passes.
    step += Math.max(0, text.length - room - 1);
  }
  // The sentence never settled although there is room left: with `hard`, keep
  // the front of it, cut to the room, rather than say nothing.
  if (!hard) return '';
  return continuationLines(asked, { maxWords: Math.min(MAX_PREVIOUS, room) }).slice(0, room).trim();
}

/**
 * The characters left for the continuity sentence once every fixed part of the
 * request is in, with a little spare so `fitted` never has to drop a whole
 * piece to stay inside MAX_REQUEST.
 * @param {string[]} parts the fixed parts, already built
 * @returns {number}
 */
export function carryRoom(parts) {
  const used = parts.reduce((sum, part) => sum + (typeof part === 'string' ? part.length : 0), 0);
  // The space that joins the carry to the safety line, then the spare.
  return Math.max(0, MAX_REQUEST - used - 1 - 20);
}

/**
 * The words to paste into ChatGPT for one request.
 * @param {object} [options]
 * @param {string} [options.mode] one of MODES; anything else is 'scene'
 * @param {string} [options.what] the child's own words
 * @param {RequestShape} [options.shape] from describeShape
 * @param {string} [options.style] a key of STYLE_WORDS
 * @param {RequestStory | null} [options.story] null means "do not use the story"
 * @param {{ name: string, looks: string }[]} [options.characters]
 * @param {string} [options.kind] an OBJECT_KINDS id
 * @param {object} [options.character] the My characters picker values
 * @param {string} [options.light] a key of LIGHTS; scenes and panels only
 * @param {string} [options.camera] a key of CAMERAS; scenes and panels only
 * @param {{ choice?: string, previousWords?: string | null, hasPicture?: boolean } | null} [options.continuity]
 *   the last scene to carry on from; scenes and panels only
 * @param {{ style?: string, light?: string } | null} [options.artLook]
 *   the look saved once for this comic; scenes and panels only
 * @returns {string}
 */
export function buildRequest({ mode, what, shape, style, story, characters, kind, character, light, camera, continuity, artLook } = {}) {
  const chosen = MODES.indexOf(mode) === -1 ? 'scene' : mode;
  const words = cleanField(what, MAX_WHAT);
  const shapeText = shape && typeof shape.text === 'string' ? shape.text : '';
  const shapePart = `Shape: ${shapeText}${shapeText ? ', ' : ''}${CLOSEST}`;
  // The comic's own look stands in for a style the caller did not pick, so even
  // "New place" keeps it.
  const styleKey = tableWord(STYLE_WORDS, style) ? style : (lookStyle(artLook) || DEFAULT_STYLE);

  // The My characters words, unchanged, but wrapped like every other request:
  // the safety line first (a child's picture words never take it away) and the
  // friendly line last.
  if (chosen === 'character') return `${SAFETY_LINE} ${buildPrompt(character || {})} ${FRIENDLY_LINE}`;

  if (chosen === 'sticker') {
    const head = `${SAFETY_LINE} Please draw one sticker for a kids' comic: `;
    // A sticker is one thing on a white shelf: the app cuts the white away and
    // adds its own white edge, so nothing else may be in the picture.
    const tail = '. One single thing only, centred, filling about 80% of a square picture. '
      + `${realismSentence('sticker')} `
      + 'Bright clear colours. Plain pure white background, no shadow under it. '
      + `${NO_WORDS_LINE} No letters or numbers anywhere. Nothing else in the picture. `
      + `Shape: ${STICKER_SHAPE}, ${CLOSEST}. ${FRIENDLY_LINE}`;
    return fitted(head, words || 'a happy dragon', [], tail);
  }

  if (chosen === 'object') {
    const pick = objectKind(kind);
    const objectStyle = OBJECT_STYLE_WORDS[styleKey] || OBJECT_STYLE_WORDS[DEFAULT_STYLE];
    const head = `${SAFETY_LINE} Please draw one ${pick.words} for a kids' comic: `;
    // An object keeps its own fixed studio light and three-quarter view, so the
    // light and camera pickers (which frame a whole scene) do not apply to it.
    const tail = '. Make it look 3D: smooth shading, depth and a soft shadow just under it, like a toy or a game model, but drawn, not a photo.'
      + ` Style: ${objectStyle}. Show the whole thing, centred, with a little space around it. `
      + `Plain white background, no text, no people, no other objects. ${REALISM_WORDS.object} `
      + `${NO_WORDS_LINE} ${shapePart}. ${FRIENDLY_LINE}`;
    return fitted(head, words || pick.example, [], tail);
  }

  const storyText = story ? storyLine(story) : '';
  const storyUnit = storyText ? `. The story here: ${storyText}` : '';
  const styleWords = STYLE_WORDS[styleKey];
  // The last scene and the comic's look go straight after the safety line, so
  // ChatGPT reads them before it reads what to draw next. They are measured
  // against what the child's own words, the story and the fixed tail already
  // need, so a cut never takes away the newest place: the quote shrinks first.

  if (chosen === 'panel') {
    const list = characterList(characters);
    const body = words || 'the characters having an adventure';
    const tail = `. Style: ${styleWords}. ${lookWords('panel', light, camera)} ${shapePart}, filling the whole picture edge to edge. `
      + 'Leave some empty sky or wall at the top for speech bubbles. '
      + `${NO_WORDS_LINE} I will add them. ${FRIENDLY_LINE}`;
    const segments = [];
    if (list) segments.push(`. Characters: ${list}`);
    if (storyUnit) segments.push(storyUnit);
    const opener = " Please draw one panel of a kids' comic with made-up characters (not real people): ";
    const carry = carryWords(continuity, artLook, carryRoom([SAFETY_LINE, opener, body, ...segments, tail]));
    const head = `${SAFETY_LINE}${carry ? ` ${carry}` : ''}${opener}`;
    return fitted(head, body, segments, tail);
  }

  const body = words || 'a fun place for an adventure';
  const tail = `. Style: ${styleWords}. ${lookWords('scene', light, camera)} ${shapePart}, filling the whole picture edge to edge. `
    + `No people, no characters, no frame. ${NO_WORDS_LINE} `
    + FRIENDLY_LINE;
  const segments = storyUnit ? [storyUnit] : [];
  const opener = " Please draw a background for a kids' comic: ";
  const carry = carryWords(continuity, artLook, carryRoom([SAFETY_LINE, opener, body, ...segments, tail]));
  const head = `${SAFETY_LINE}${carry ? ` ${carry}` : ''}${opener}`;
  return fitted(head, body, segments, tail);
}
