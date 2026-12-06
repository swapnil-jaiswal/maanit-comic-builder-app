/**
 * The "modern" character style (pack modern-basic): 13 full-figure layers,
 * each a 300 x 900 SVG drawn in the same frame, painted in MODERN_SLOTS order
 * on top of each other. Pure helpers only (no DOM, no Fabric), so the
 * renderer, the builder preview and the unit tests share them.
 *
 * Colour keys in the art: MAIN_KEY (#ff00ff) is the part's own colour (skin
 * for body, ears and head; hair for hair and eyebrows; the clothes colours),
 * SKIN_KEY (#00ffff) is skin showing inside another part (a neckline).
 */

export const MODERN_STYLE = 'modern';
export const MODERN_PACK = 'modern-basic';

/** Paint order, back to front. */
export const MODERN_SLOTS = Object.freeze([
  'hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head',
  'eyes', 'eyebrows', 'nose', 'mouth', 'hair-front', 'glasses',
]);

/** The frame every part is drawn in. */
export const MODERN_FRAME = Object.freeze({ w: 300, h: 900 });

/** Slots whose art changes with the expression (item id "<base>-<expression>"). */
export const EXPRESSIVE_SLOTS = Object.freeze(['eyes', 'eyebrows', 'mouth']);

/** Which character.colors key each slot's MAIN_KEY takes (missing: not recoloured). */
export const MODERN_SLOT_COLOURS = Object.freeze({
  'hair-back': 'hair', body: 'skin', bottoms: 'pants', shoes: 'shoes', shirt: 'shirt',
  ears: 'skin', head: 'skin', eyebrows: 'hair', 'hair-front': 'hair',
});

export const MAIN_KEY = '#ff00ff';
export const SKIN_KEY = '#00ffff';


/** Colour choices. Skin: natural tones, light to deep. */
export const MODERN_SWATCHES = Object.freeze({
  skin: Object.freeze(['#f7dac6', '#efc7a0', '#dba77c', '#c08558', '#9b623c', '#66402a', '#4a2c1d']),
  hair: Object.freeze(['#211c1f', '#3f2a1d', '#7b4a28', '#e9c46a', '#c2502a', '#9e9e9e']),
  shirt: Object.freeze(['#2bb3a3', '#ff7a6b', '#ffc93c', '#9b6fd6', '#ff9a3c', '#4a90e2', '#ffffff', '#212121']),
  pants: Object.freeze(['#34495e', '#3b4a8f', '#5b3a8c', '#3f8f5a', '#7c4037', '#9e9e9e', '#c62828', '#212121']),
  shoes: Object.freeze(['#e84a5f', '#4a90e2', '#ffd23f', '#3f8f5a', '#ffffff', '#212121']),
});

/** The colour each key falls back to: the defaults of a fresh modern kid. */
export const MODERN_DEFAULT_COLOURS = Object.freeze({
  skin: MODERN_SWATCHES.skin[2], hair: MODERN_SWATCHES.hair[1], shirt: MODERN_SWATCHES.shirt[0],
  pants: MODERN_SWATCHES.pants[0], shoes: MODERN_SWATCHES.shoes[0],
});

/**
 * A character's colours, every key filled in: a character saved without a
 * colour (or with only some of them) still draws in the default ones.
 * @param {object | null | undefined} character
 */
export function modernColours(character) {
  return { ...MODERN_DEFAULT_COLOURS, ...((character && character.colors) || {}) };
}

/**
 * How much of the 300 x 900 art frame the drawn figure covers, top to toe.
 * The figure stands in the middle of the frame with room above and below it,
 * so the frame is a lot taller than the kid in it.
 */
export const MODERN_INK_HEIGHT = 695;

/**
 * Default size of a modern character placed on a page (1 : 3, like the frame).
 * The box is bigger than a blocky kid's (300 x 600) so that the *figure*
 * inside the frame ends up as tall as a blocky kid: 695 / 900 of 750 is 579
 * page units, about the 588 a blocky kid's art covers of its 600-high box.
 */
export const MODERN_PLACE = Object.freeze({ w: 250, h: 750 });

/**
 * The one box every layer is drawn in: the 300 x 900 frame scaled to fit
 * inside w x h, centred across, feet on the floor of the box.
 * @param {number} w
 * @param {number} h
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function modernBox(w, h) {
  const s = Math.min(w / MODERN_FRAME.w, h / MODERN_FRAME.h);
  const bw = MODERN_FRAME.w * s;
  const bh = MODERN_FRAME.h * s;
  return { x: (w - bw) / 2, y: h - bh, w: bw, h: bh };
}

/**
 * The pack item to draw for a slot: the character's choice (or the slot's
 * default), switched to its expression variant when the pack has one.
 * @param {object} pack pack index
 * @param {object} character
 * @param {string} slot
 * @param {string | null} expression
 * @returns {string | null} "<pack>/<item>"
 */
export function modernPartRef(pack, character, slot, expression) {
  const has = (id) => pack.items.some((i) => i.id === id && i.kind === 'part' && i.slot === slot);
  const chosen = character.parts && character.parts[slot];
  let base = chosen ? String(chosen).split('/')[1] : null;
  if (!base || !has(base)) {
    const fallback = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes('default'));
    base = fallback ? fallback.id : null;
  }
  if (!base) return null;
  if (expression && expression !== 'happy' && EXPRESSIVE_SLOTS.includes(slot) && has(`${base}-${expression}`)) {
    return `${pack.id}/${base}-${expression}`;
  }
  return `${pack.id}/${base}`;
}

/**
 * Every layer to draw, back to front.
 * @returns {{ slot: string, ref: string, colour: string | null }[]}
 */
export function modernLayers(pack, character, expression) {
  const out = [];
  const colours = modernColours(character);
  for (const slot of MODERN_SLOTS) {
    const ref = modernPartRef(pack, character, slot, expression);
    if (!ref) continue;
    const key = MODERN_SLOT_COLOURS[slot];
    out.push({ slot, ref, colour: key ? (colours[key] || null) : null });
  }
  return out;
}

/**
 * What a drawn modern figure depends on: the expression, the part of every
 * slot and every colour. A move or a resize changes none of it, so the
 * renderer can keep the 13 layers it already parsed.
 * @param {object} character
 * @param {string | null} expression
 * @returns {string}
 */
export function modernSignature(character, expression) {
  const parts = character.parts || {};
  const ordered = {};
  for (const slot of MODERN_SLOTS) if (parts[slot]) ordered[slot] = parts[slot];
  return `${expression || 'happy'}|${JSON.stringify(ordered)}|${JSON.stringify(modernColours(character))}`;
}

/** Drawing elements an SVG can hold; a pack layer with none of them is blank. */
const DRAWING = /<(path|rect|circle|ellipse|polygon|polyline|line|text|image)[\s/>]/i;

/**
 * Is this pack art an empty layer (glasses-none, an empty hair-back)?
 * @param {string} svg
 */
export function isEmptyLayer(svg) {
  return !DRAWING.test(String(svg || ''));
}

/**
 * Replace both colour keys in ONE case-insensitive pass, so a chosen colour
 * that happens to be #00ffff (or #ff00ff) is never replaced a second time.
 * A key with no chosen colour keeps its original spelling.
 * @param {string} svg
 * @param {string | null} main colour for MAIN_KEY
 * @param {string | null} skin colour for SKIN_KEY
 */
export function recolourModern(svg, main, skin) {
  return String(svg || '').replace(/#ff00ff|#00ffff/gi, (match) => {
    const isMain = match.toLowerCase() === MAIN_KEY;
    const colour = isMain ? main : skin;
    return colour || match;
  });
}

/** Default parts, by slot. */
export const MODERN_DEFAULT_PARTS = Object.freeze({
  'hair-back': 'hair-back-crop', body: 'body-kid', bottoms: 'bottoms-trousers', shoes: 'shoes-trainers',
  shirt: 'shirt-tee', ears: 'ears-kid', head: 'head-round', eyes: 'eyes-round', eyebrows: 'eyebrows-soft',
  nose: 'nose-button', mouth: 'mouth-thin', 'hair-front': 'hair-front-crop', glasses: 'glasses-none',
});

/** The default parts as "<pack>/<item>" refs. */
export function modernDefaultParts() {
  const parts = {};
  for (const slot of MODERN_SLOTS) parts[slot] = `${MODERN_PACK}/${MODERN_DEFAULT_PARTS[slot]}`;
  return parts;
}

/**
 * A fresh modern character.
 * @param {string} id
 */
export function blankModern(id) {
  return {
    id,
    name: '',
    style: MODERN_STYLE,
    parts: modernDefaultParts(),
    colors: {
      skin: MODERN_SWATCHES.skin[2], hair: MODERN_SWATCHES.hair[1], shirt: MODERN_SWATCHES.shirt[0],
      pants: MODERN_SWATCHES.pants[0], shoes: MODERN_SWATCHES.shoes[0],
    },
  };
}
