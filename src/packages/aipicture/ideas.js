/**
 * The ideas a child can start from in "✨ Make with ChatGPT": twelve places
 * to draw as a background, and ten things to draw as an object. Each one
 * only fills the "What should be in it?" box (and, for a thing, its kind);
 * the request itself is still built by ./request.js, so the safety, realism
 * and friendly sentences are the same as for words the child types.
 *
 * Every name is original, so the picture a grown-up makes with ChatGPT is
 * ours to keep. No DOM, no browser APIs, no network: the idea test reads
 * these tables in a node environment.
 *
 * @typedef {object} Idea
 * @property {string} id      a short name, unique among all ideas
 * @property {string} emoji   the one picture on the button
 * @property {string} label   one to three plain words, at most 20 letters
 * @property {'scene' | 'object'} mode
 * @property {string} [kind]  an OBJECT_KINDS id, for an object only
 * @property {string} what    the words the box is filled with, at most 120
 */

/**
 * Twelve places for a background, in the order the dialog shows them.
 * @type {readonly Idea[]}
 */
export const SCENE_IDEAS = Object.freeze([
  Object.freeze({
    id: 'block-village',
    emoji: '🏘️',
    label: 'Block village',
    mode: 'scene',
    what: 'a little village of cube houses at sunset, warm orange light, a path winding between the houses',
  }),
  Object.freeze({
    id: 'crystal-cave',
    emoji: '💎',
    label: 'Crystal cave',
    mode: 'scene',
    what: 'a crystal cave with glowing blue and purple crystals on the walls, a calm pool of water, dark rock around',
  }),
  Object.freeze({
    id: 'sky-island',
    emoji: '☁️',
    label: 'Sky island',
    mode: 'scene',
    what: 'a small island floating high in the sky, a waterfall falling off the edge, fluffy clouds far below',
  }),
  Object.freeze({
    id: 'desert-temple',
    emoji: '🏜️',
    label: 'Desert temple',
    mode: 'scene',
    what: 'an old desert temple with tall stone steps and carved walls, sand dunes and a bright blue sky around it',
  }),
  Object.freeze({
    id: 'snowy-peak',
    emoji: '🏔️',
    label: 'Snowy peak',
    mode: 'scene',
    what: 'a snowy mountain peak with steep icy cliffs, a small wooden hut and dark pine trees further down',
  }),
  Object.freeze({
    id: 'jungle-river',
    emoji: '🌴',
    label: 'Jungle river',
    mode: 'scene',
    what: 'a wide jungle river with big green leaves, a small wooden boat, bright birds and vines hanging down',
  }),
  Object.freeze({
    id: 'lava-cave',
    emoji: '🌋',
    label: 'Lava cave',
    mode: 'scene',
    what: 'a friendly lava cave with slow glowing orange lava, dark warm rocks and a safe stone path across',
  }),
  Object.freeze({
    id: 'harbour',
    emoji: '⛵',
    label: 'Harbour town',
    mode: 'scene',
    what: 'a busy little harbour with wooden boats, a stone pier, stacked crates and a striped lighthouse',
  }),
  Object.freeze({
    id: 'mushroom-forest',
    emoji: '🍄',
    label: 'Mushroom forest',
    mode: 'scene',
    what: 'a mushroom forest with giant spotted mushrooms, soft green light and a winding path between the stems',
  }),
  Object.freeze({
    id: 'castle-courtyard',
    emoji: '🏰',
    label: 'Castle courtyard',
    mode: 'scene',
    what: 'a castle courtyard with tall stone walls, a big wooden gate, bright flags and a round fountain',
  }),
  Object.freeze({
    id: 'reef',
    emoji: '🐠',
    label: 'Underwater reef',
    mode: 'scene',
    what: 'an underwater reef with colourful coral, small fish, clear blue water and sunlight rays from above',
  }),
  Object.freeze({
    id: 'night-camp',
    emoji: '🔥',
    label: 'Night camp',
    mode: 'scene',
    what: 'a night camp with a small tent, a crackling campfire, tall pine trees and a sky full of stars',
  }),
]);

/**
 * Ten things to draw as an object, each with the kind it fits best, in the
 * order the dialog shows them.
 * @type {readonly Idea[]}
 */
export const OBJECT_IDEAS = Object.freeze([
  Object.freeze({
    id: 'crystal-ore',
    emoji: '💠',
    label: 'Crystal ore',
    mode: 'object',
    kind: 'other',
    what: 'a lump of pale blue crystal ore in grey rock, with a few shiny crystal shards sticking out',
  }),
  Object.freeze({
    id: 'chest',
    emoji: '🧰',
    label: 'Treasure chest',
    mode: 'object',
    kind: 'other',
    what: 'a wooden treasure chest with dark metal bands and a small round lock on the front',
  }),
  Object.freeze({
    id: 'lantern',
    emoji: '🏮',
    label: 'Lantern',
    mode: 'object',
    kind: 'tool',
    what: 'a small wooden lantern with a warm glowing light inside and a metal handle on top',
  }),
  Object.freeze({
    id: 'bench',
    emoji: '🪑',
    label: 'Wooden bench',
    mode: 'object',
    kind: 'nature',
    what: 'a simple wooden bench with thick planks and sturdy legs, no one sitting on it',
  }),
  Object.freeze({
    id: 'portal-frame',
    emoji: '🌀',
    label: 'Portal frame',
    mode: 'object',
    kind: 'other',
    what: 'a tall frame of dark stone blocks shaped like a doorway, with a glowing purple swirl inside',
  }),
  Object.freeze({
    id: 'cart',
    emoji: '🛒',
    label: 'Hand cart',
    mode: 'object',
    kind: 'vehicle',
    what: 'a small wooden hand cart with two wheels, a long handle and a few empty crates on it',
  }),
  Object.freeze({
    id: 'bridge',
    emoji: '🌉',
    label: 'Wooden bridge',
    mode: 'object',
    kind: 'building',
    what: 'a wooden bridge with thick planks and side rails, a little arch in the middle',
  }),
  Object.freeze({
    id: 'tree',
    emoji: '🌳',
    label: 'Big tree',
    mode: 'object',
    kind: 'nature',
    what: 'a big round tree with a thick brown trunk and lots of green leaves, seen from one side',
  }),
  Object.freeze({
    id: 'well',
    emoji: '🪣',
    label: 'Stone well',
    mode: 'object',
    kind: 'building',
    what: 'a round stone well with a small wooden roof, a bucket on a rope and moss between the stones',
  }),
  Object.freeze({
    id: 'tent',
    emoji: '⛺',
    label: 'Tent',
    mode: 'object',
    kind: 'building',
    what: 'a small triangle tent made of green cloth with two wooden poles and an open flap',
  }),
]);

/** Every idea, the places first, in the order the dialog shows them. */
export const IDEAS = Object.freeze([...SCENE_IDEAS, ...OBJECT_IDEAS]);

/**
 * The ideas for a mode: the places for a background or a panel, the things
 * for an object, and an empty list for a character.
 * @param {unknown} mode
 * @returns {readonly Idea[]}
 */
export function ideasFor(mode) {
  if (mode === 'object') return OBJECT_IDEAS;
  if (mode === 'scene' || mode === 'panel') return SCENE_IDEAS;
  return [];
}

/**
 * The idea with that id, or null.
 * @param {unknown} id
 * @returns {Idea | null}
 */
export function ideaById(id) {
  return IDEAS.find((idea) => idea.id === id) || null;
}
