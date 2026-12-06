/**
 * The appearance choices the builder offers for the block-world style (pack
 * blockworld-basic). Pure data and pure functions: no imports, no DOM, so the
 * unit tests and the builder share exactly one list of options.
 *
 * Each option names a base item in the pack: "<slot>-<value>", where the slot
 * is the longest slot name the item id starts with. The three people of the
 * sample are the looks on offer (explorer, builder, trader); the pets and
 * monsters are fixed presets and are not built here.
 */

/** Item id prefix of every block-world part ("<pack>/<item>"). */
const PACK = 'blockworld-basic';

/** Creature bodies: these characters keep their own look. */
const CREATURE_BODIES = Object.freeze(['body-fox', 'body-golem', 'body-dragon']);

/**
 * Which layers each group writes (the top is one piece of art across body and
 * arms, so it sets two slots; the other groups set one).
 * @type {Readonly<Record<string, readonly string[]>>}
 */
const GROUP_SLOTS = Object.freeze({
  hair: Object.freeze(['hair-front']),
  buns: Object.freeze(['hair-back']),
  head: Object.freeze(['head']),
  top: Object.freeze(['body', 'arms']),
  bottoms: Object.freeze(['legs']),
  shoes: Object.freeze(['shoes']),
  hat: Object.freeze(['hat']),
  backpack: Object.freeze(['back']),
  belt: Object.freeze(['accessory']),
  held: Object.freeze(['held']),
});

/** @typedef {{ value: string, label: string }} BlockworldOption */
/** @typedef {{ key: string, label: string, options: readonly BlockworldOption[] }} BlockworldGroup */

/** @param {BlockworldOption[]} options */
function freeze(options) {
  return Object.freeze(options.map((option) => Object.freeze(option)));
}

/**
 * The option rows, in display order.
 *
 * The hair labels describe the art in the sample: Tavi's raised spiky tufts,
 * Nira's short band, Bonto's side tufts. (His face is a plain head with real
 * eyes and a mouth, so nothing is drawn over it.) The Hat row only offers
 * hats the pack actually draws: the sample gives Tavi and Nira bare heads
 * (hat-explorer and hat-builder art is empty), so there is just Bonto's hat.
 */
export const BLOCKWORLD_GROUPS = Object.freeze([
  Object.freeze({
    key: 'hair',
    label: '💇 Hair',
    options: freeze([
      { value: 'explorer', label: 'Spiky' },
      { value: 'builder', label: 'Short' },
      { value: 'trader', label: 'Side tufts' },
      { value: 'none', label: 'None' },
    ]),
  }),
  Object.freeze({
    key: 'buns',
    label: '🎀 Buns',
    options: freeze([
      { value: 'builder', label: 'Buns' },
      { value: 'none', label: 'No buns' },
    ]),
  }),
  Object.freeze({
    key: 'head',
    label: '🙂 Face',
    options: freeze([
      { value: 'explorer', label: 'Plain' },
      { value: 'trader', label: 'Big nose' },
    ]),
  }),
  Object.freeze({
    key: 'top',
    label: '🧥 Top',
    options: freeze([
      { value: 'explorer', label: 'Jacket' },
      { value: 'builder', label: 'Overalls' },
      { value: 'trader', label: 'Coat' },
    ]),
  }),
  Object.freeze({
    key: 'bottoms',
    label: '👖 Legs',
    options: freeze([
      { value: 'explorer', label: 'Explorer' },
      { value: 'builder', label: 'Builder' },
      { value: 'trader', label: 'Trader' },
    ]),
  }),
  Object.freeze({
    key: 'shoes',
    label: '🥾 Boots',
    options: freeze([
      { value: 'explorer', label: 'Explorer' },
      { value: 'builder', label: 'Builder' },
      { value: 'trader', label: 'Trader' },
    ]),
  }),
  Object.freeze({
    key: 'hat',
    label: '🎩 Hat',
    options: freeze([
      { value: 'none', label: 'No hat' },
      { value: 'trader', label: 'Trader hat' },
    ]),
  }),
  Object.freeze({
    key: 'backpack',
    label: '🎒 Backpack',
    options: freeze([
      { value: 'none', label: 'No backpack' },
      { value: 'explorer', label: 'Backpack' },
    ]),
  }),
  Object.freeze({
    key: 'belt',
    label: '🧰 Belt',
    options: freeze([
      { value: 'none', label: 'No belt' },
      { value: 'builder', label: 'Tool belt' },
      { value: 'trader', label: 'Apron' },
    ]),
  }),
  Object.freeze({
    key: 'held',
    label: '✋ Holding',
    options: freeze([
      { value: 'none', label: 'Nothing' },
      { value: 'explorer', label: 'Rolled map' },
      { value: 'builder', label: 'Mallet' },
      { value: 'trader', label: 'Ticket' },
    ]),
  }),
]);

/** The colour rows, in display order. */
export const BLOCKWORLD_COLOUR_KEYS = Object.freeze(['skin', 'hair', 'shirt', 'pants', 'shoes', 'hat']);

export const BLOCKWORLD_COLOUR_LABELS = Object.freeze({
  skin: 'Skin', hair: 'Hair', shirt: 'Top', pants: 'Bottom', shoes: 'Shoes', hat: 'Hat',
});

/** @param {string} key @returns {BlockworldGroup | undefined} */
function groupFor(key) {
  return BLOCKWORLD_GROUPS.find((group) => group.key === key);
}

/**
 * The value a character has for one group, read back from its parts. Falls
 * back to '' when the part is not a block-world item, so a half-made
 * character never breaks the builder.
 * @param {object} character
 * @param {string} key
 * @returns {string}
 */
export function blockworldOptionValue(character, key) {
  const slots = GROUP_SLOTS[key];
  if (!slots) throw new Error(`Unknown block-world option group "${key}".`);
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
export function applyBlockworldOption(character, key, value) {
  const slots = GROUP_SLOTS[key];
  if (!slots) throw new Error(`Unknown block-world option group "${key}".`);
  const group = groupFor(key);
  if (!group.options.some((option) => option.value === value)) {
    throw new Error(`"${value}" is not an option for ${key}.`);
  }
  const parts = { ...((character && character.parts) || {}) };
  for (const slot of slots) parts[slot] = `${PACK}/${slot}-${value}`;
  return { ...character, parts };
}

/**
 * Whether the builder may change this character: the pets and monsters are
 * fixed presets, so only people (and a character without a body yet) are
 * editable.
 * @param {object} character
 * @returns {boolean}
 */
export function canEditBlockworld(character) {
  const body = character && character.parts ? character.parts.body : null;
  if (typeof body !== 'string') return true;
  return !CREATURE_BODIES.includes(body.split('/')[1]);
}
