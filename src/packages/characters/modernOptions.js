/**
 * The appearance choices the builder offers for the modern style (pack
 * modern-basic). Pure data and pure functions: no imports, no DOM, so the
 * unit tests and the builder share exactly one list of options.
 *
 * Each option names a base item in the pack: "<slot>-<value>" (the hair
 * choice sets both the front and the back layer).
 */

/** Item id prefix of every modern part ("<pack>/<item>"). */
const PACK = 'modern-basic';

/**
 * The hair choice writes two layers; every other group writes one slot.
 * The slot is the longest slot name the item id starts with.
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const GROUP_SLOTS = Object.freeze({
  hair: Object.freeze(['hair-front', 'hair-back']),
  head: Object.freeze(['head']),
  eyes: Object.freeze(['eyes']),
  nose: Object.freeze(['nose']),
  mouth: Object.freeze(['mouth']),
  glasses: Object.freeze(['glasses']),
  shirt: Object.freeze(['shirt']),
  bottoms: Object.freeze(['bottoms']),
});

/** @typedef {{ value: string, label: string }} ModernOption */
/** @typedef {{ key: string, label: string, options: readonly ModernOption[] }} ModernGroup */

/** @param {ModernOption[]} options */
function freeze(options) {
  return Object.freeze(options.map((option) => Object.freeze(option)));
}

/** The option rows, in display order. */
export const MODERN_GROUPS = Object.freeze([
  Object.freeze({
    key: 'hair',
    label: '💇 Hair',
    options: freeze([
      { value: 'straight', label: 'Straight' },
      { value: 'wavy', label: 'Wavy' },
      { value: 'curly', label: 'Curly' },
      { value: 'coily', label: 'Coily / afro' },
      { value: 'braids', label: 'Braids' },
      { value: 'crop', label: 'Short crop' },
    ]),
  }),
  Object.freeze({
    key: 'head',
    label: '🙂 Face',
    options: freeze([
      { value: 'round', label: 'Round' },
      { value: 'oval', label: 'Oval' },
    ]),
  }),
  Object.freeze({
    key: 'eyes',
    label: '👀 Eyes',
    options: freeze([
      { value: 'round', label: 'Round' },
      { value: 'almond', label: 'Almond' },
    ]),
  }),
  Object.freeze({
    key: 'nose',
    label: '👃 Nose',
    options: freeze([
      { value: 'button', label: 'Button' },
      { value: 'wider', label: 'Wider' },
    ]),
  }),
  Object.freeze({
    key: 'mouth',
    label: '👄 Lips',
    options: freeze([
      { value: 'thin', label: 'Thin' },
      { value: 'full', label: 'Full' },
    ]),
  }),
  Object.freeze({
    key: 'glasses',
    label: '👓 Glasses',
    options: freeze([
      { value: 'none', label: 'No glasses' },
      { value: 'round', label: 'Glasses' },
    ]),
  }),
  Object.freeze({
    key: 'shirt',
    label: '👕 Top',
    options: freeze([
      { value: 'tee', label: 'T-shirt' },
      { value: 'stripe', label: 'Stripes' },
    ]),
  }),
  Object.freeze({
    key: 'bottoms',
    label: '👖 Bottom',
    options: freeze([
      { value: 'trousers', label: 'Trousers' },
      { value: 'skirt', label: 'Skirt' },
    ]),
  }),
]);

/** The colour rows, in display order. */
export const MODERN_COLOUR_KEYS = Object.freeze(['skin', 'hair', 'shirt', 'pants', 'shoes']);

export const MODERN_COLOUR_LABELS = Object.freeze({
  skin: 'Skin', hair: 'Hair', shirt: 'Top', pants: 'Bottom', shoes: 'Shoes',
});

/** @param {string} key @returns {ModernGroup | undefined} */
function groupFor(key) {
  return MODERN_GROUPS.find((group) => group.key === key);
}

/**
 * The value a character has for one group, read back from its parts (the
 * hair is read from the front layer). Falls back to '' when the part is not
 * a modern item, so a half-made character never breaks the builder.
 * @param {object} character
 * @param {string} key
 * @returns {string}
 */
export function modernOptionValue(character, key) {
  const slots = GROUP_SLOTS[key];
  if (!slots) throw new Error(`Unknown modern option group "${key}".`);
  const parts = (character && character.parts) || {};
  const slot = slots[0];
  const ref = parts[slot];
  if (typeof ref !== 'string' || ref.indexOf(`${PACK}/`) !== 0) return '';
  const item = ref.slice(PACK.length + 1);
  return item.indexOf(`${slot}-`) === 0 ? item.slice(slot.length + 1) : '';
}

/**
 * Set one appearance choice. The character is copied, never changed.
 * @param {object} character
 * @param {string} key
 * @param {string} value
 * @returns {object} a new character
 */
export function applyModernOption(character, key, value) {
  const slots = GROUP_SLOTS[key];
  if (!slots) throw new Error(`Unknown modern option group "${key}".`);
  const group = groupFor(key);
  if (!group.options.some((option) => option.value === value)) {
    throw new Error(`"${value}" is not an option for ${key}.`);
  }
  const parts = { ...((character && character.parts) || {}) };
  for (const slot of slots) parts[slot] = `${PACK}/${slot}-${value}`;
  return { ...character, parts };
}
