/**
 * The fancy title's looks and colour sets (addendum 2, F5).
 *
 * A caption may carry a `fancy` field:
 *
 *     fancy: { look: 'hero' | 'ribbon' | 'spooky' | 'cool',
 *              colours: 'red' | 'blue' | 'green' | 'purple' | 'gold',
 *              curve: 0 | 1 | 2, pop: boolean }
 *
 * Absent means an ordinary caption, so every caption drawn before this field
 * existed keeps exactly the same pixels. Format 7's checker refuses an
 * unknown look, colour set or curve; this file is the one list of the values
 * it accepts, so the panel, the renderer and the checker cannot drift apart.
 *
 * Nothing here touches Fabric.js or the DOM: plain objects in, plain objects
 * out, so it can be unit tested in Node and read by any worker.
 *
 * @typedef {'hero' | 'ribbon' | 'spooky' | 'cool'} FancyLookId
 * @typedef {'red' | 'blue' | 'green' | 'purple' | 'gold'} FancyColourId
 * @typedef {{ look: FancyLookId, colours: FancyColourId, curve: 0 | 1 | 2, pop: boolean }} Fancy
 */

/**
 * The four looks, in the order the panel shows them: the hero title, then the
 * ribbon banner, then the two joke looks. `label` is the words on the tile and
 * `emoji` the picture beside it; both are shown to the child as they are.
 * @type {ReadonlyArray<Readonly<{ id: FancyLookId, label: string, emoji: string }>>}
 */
export const FANCY_LOOKS = Object.freeze([
  Object.freeze({ id: 'hero', label: 'Hero title', emoji: '💥' }),
  Object.freeze({ id: 'ribbon', label: 'Ribbon banner', emoji: '🎗️' }),
  Object.freeze({ id: 'spooky', label: 'Spooky letters', emoji: '👻' }),
  Object.freeze({ id: 'cool', label: 'Cool letters', emoji: '😎' }),
]);

/**
 * The five colour sets. One tap in the panel changes the whole title, so a
 * set holds every colour the drawing needs:
 *
 * - `face` the inside of the letters
 * - `outer` the thick outside line and the word's solid edge
 * - `inner` the light line between the face and the outer line
 * - `extrude` the solid edge drawn behind the letters, down and right
 * - `ribbon` the banner behind a ribbon title
 * - `ribbonInner` the banner's line and its folded ends
 *
 * @type {Readonly<Record<FancyColourId, Readonly<Record<'face' | 'outer' | 'inner' | 'extrude' | 'ribbon' | 'ribbonInner', string>>>>}
 */
export const FANCY_COLOURS = Object.freeze({
  red: Object.freeze({
    face: '#e03131',
    outer: '#1b1b1b',
    inner: '#ffd7d0',
    extrude: '#8f1d1d',
    ribbon: '#ffc9c9',
    ribbonInner: '#c92a2a',
  }),
  blue: Object.freeze({
    face: '#1c7ed6',
    outer: '#10243d',
    inner: '#d7ebff',
    extrude: '#0b4f8a',
    ribbon: '#a5d8ff',
    ribbonInner: '#1864ab',
  }),
  green: Object.freeze({
    face: '#2f9e44',
    outer: '#12250f',
    inner: '#d8f5d0',
    extrude: '#186a2c',
    ribbon: '#b2f2bb',
    ribbonInner: '#2b8a3e',
  }),
  purple: Object.freeze({
    face: '#7048e8',
    outer: '#1e1240',
    inner: '#e5dbff',
    extrude: '#4a2f9e',
    ribbon: '#d0bfff',
    ribbonInner: '#5f3dc4',
  }),
  gold: Object.freeze({
    face: '#f2b705',
    outer: '#2a1c00',
    inner: '#fff3bf',
    extrude: '#a67c00',
    ribbon: '#ffe8a3',
    ribbonInner: '#b37700',
  }),
});

/**
 * The three curves the panel offers: flat, a gentle arch, a big arch. The
 * numbers are what the format stores and what the drawing reads.
 * @type {ReadonlyArray<0 | 1 | 2>}
 */
export const CURVES = Object.freeze([0, 1, 2]);

/** The look ids, in the panel's order. @type {ReadonlyArray<FancyLookId>} */
const LOOK_IDS = Object.freeze(FANCY_LOOKS.map((look) => look.id));
/** The colour set ids, so a stored value can be checked. @type {ReadonlyArray<FancyColourId>} */
const COLOUR_IDS = Object.freeze(/** @type {FancyColourId[]} */ (Object.keys(FANCY_COLOURS)));

/**
 * What a fresh title of each look starts as, so the first tap already looks
 * like the picture on the tile: a red arched hero title, a gold straight
 * ribbon, green wavy letters and cool blue letters.
 * @type {Record<FancyLookId, Readonly<{ colours: FancyColourId, curve: 0 | 1 | 2 }>>}
 */
const START = Object.freeze({
  hero: Object.freeze({ colours: 'red', curve: 1 }),
  ribbon: Object.freeze({ colours: 'gold', curve: 0 }),
  spooky: Object.freeze({ colours: 'green', curve: 1 }),
  cool: Object.freeze({ colours: 'blue', curve: 0 }),
});

/**
 * The fancy field a caption gets when the child picks a look: the look, the
 * colour set and curve it starts with, and no burst yet. A new object every
 * time, so the panel and undo never share one.
 * @param {string} lookId
 * @returns {Fancy}
 */
export function defaultFancy(lookId) {
  const look = LOOK_IDS.includes(/** @type {FancyLookId} */ (lookId)) ? lookId : LOOK_IDS[0];
  const start = START[look];
  return { look, colours: start.colours, curve: start.curve, pop: false };
}

/**
 * Read a stored fancy field into the four values the drawing uses, filling in
 * anything missing or unknown from that look's starting point. The checker
 * still refuses a bad value in a comic file; this only keeps a drawing from
 * breaking on a value an older copy of the app may have written.
 * @param {unknown} raw
 * @returns {Fancy}
 */
export function normalizeFancy(raw) {
  const fancy = raw !== null && typeof raw === 'object' ? raw : {};
  const known = LOOK_IDS.includes(fancy.look) ? fancy.look : LOOK_IDS[0];
  const start = START[known];
  const colours = COLOUR_IDS.includes(fancy.colours) ? fancy.colours : start.colours;
  const curve = CURVES.includes(fancy.curve) ? fancy.curve : start.curve;
  return { look: known, colours, curve, pop: fancy.pop === true };
}
