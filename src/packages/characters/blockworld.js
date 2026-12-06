/**
 * The "block-world" character style (pack blockworld-basic): 14 full-figure
 * layers, each a 300 x 900 SVG drawn in the same frame, painted in
 * BLOCKWORLD_SLOTS order on top of each other — the same trick as the "modern"
 * style, so every part lines up by construction and the box is reused from
 * modern.js rather than copied.
 *
 * The art is built from little blocks, so every colour key carries three
 * shades instead of one: MAIN_KEYS (front / top / side) is the part's own
 * colour (clothes, hair, hat), SKIN_KEYS is skin showing inside another part
 * (hands at the end of the arms, a neckline). recolourBlock turns one picked
 * colour into those three shades.
 *
 * Pure helpers only (no DOM, no Fabric), so the renderer, the builder preview
 * and the unit tests share them. Pieces 3 (builder) and 4 (expressions) code
 * against these exports: do not rename or drop any.
 */

import {
  MODERN_SLOTS, modernPartRef, modernBox, MODERN_PLACE,
} from './modern.js';

export const BLOCKWORLD_STYLE = 'blockworld';
export const BLOCKWORLD_PACK = 'blockworld-basic';

/** Paint order, back to front. */
export const BLOCKWORLD_SLOTS = Object.freeze([
  'hair-back', 'back', 'legs', 'shoes', 'body', 'arms', 'neck', 'head',
  'eyes', 'mouth', 'hair-front', 'hat', 'accessory', 'held',
]);

/** Slots whose art changes with the expression (item id "<base>-<expression>"). */
export const BLOCKWORLD_EXPRESSIVE = Object.freeze(['eyes', 'mouth']);

/** Which character.colors key each slot's colour takes (missing: not recoloured). */
export const BLOCKWORLD_SLOT_COLOURS = Object.freeze({
  'hair-back': 'hair', legs: 'pants', shoes: 'shoes', body: 'shirt', arms: 'shirt',
  neck: 'skin', head: 'skin', 'hair-front': 'hair', hat: 'hat',
});

/** The three shades of a part's own colour, as the art draws them. */
export const MAIN_KEYS = Object.freeze({ front: '#ff00ff', top: '#ff99ff', side: '#990099' });
/** The three shades of skin inside another part (hands, neckline). */
export const SKIN_KEYS = Object.freeze({ front: '#00ffff', top: '#99ffff', side: '#009999' });

/** How much the top and side shades move away from the picked front colour. */
export const SHADE_LIGHTEN = 0.22;
export const SHADE_DARKEN = 0.25;

/**
 * Colour choices. Skin starts with the three people's own tones and adds four
 * more, light to deep; hair includes the three people's hair.
 */
export const BLOCKWORLD_SWATCHES = Object.freeze({
  skin: Object.freeze(['#f7dac6', '#edbd91', '#dfa378', '#c08558', '#946348', '#66402a', '#4a2c1d']),
  hair: Object.freeze(['#211c1f', '#58362e', '#804b3b', '#a56d50', '#c9b28e', '#66516d']),
  shirt: Object.freeze(['#dd725e', '#64b5bd', '#a495c5', '#ffc93c', '#3f8f5a', '#4a90e2', '#ffffff', '#212121']),
  pants: Object.freeze(['#77866a', '#66516d', '#64b5bd', '#34495e', '#3b4a8f', '#7c4037', '#212121']),
  shoes: Object.freeze(['#413c4d', '#e84a5f', '#4a90e2', '#ffd23f', '#ffffff', '#212121']),
  hat: Object.freeze(['#f4deb2', '#dd725e', '#66516d', '#ffc93c', '#3f8f5a', '#212121']),
});

/** The creatures of the pack: their body and eyes are one fixed drawing. */
export const CREATURES = Object.freeze(['fox', 'golem', 'dragon']);

/** A little hex maths, kept small and clamped to 00..ff. */
function channels(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hexOf(rgb) {
  return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
}

function amountOf(amount) {
  const a = Number(amount);
  if (!Number.isFinite(a)) return 0;
  return Math.max(0, Math.min(1, a));
}

/**
 * The lighter (top) shade of a colour: each channel moves towards white.
 * @param {string} hex
 * @param {number} amount 0..1
 * @returns {string} #rrggbb
 */
export function lighten(hex, amount) {
  const rgb = channels(hex);
  if (!rgb) return hex;
  const a = amountOf(amount);
  return hexOf(rgb.map((v) => v + (255 - v) * a));
}

/**
 * The darker (side) shade of a colour: each channel moves towards black.
 * @param {string} hex
 * @param {number} amount 0..1
 * @returns {string} #rrggbb
 */
export function darken(hex, amount) {
  const rgb = channels(hex);
  if (!rgb) return hex;
  const a = amountOf(amount);
  return hexOf(rgb.map((v) => v * (1 - a)));
}

/** Replace one key (either case); a null colour leaves the key alone. */
function swap(svg, key, colour) {
  if (!colour) return svg;
  return svg.split(key).join(colour).split(key.toUpperCase()).join(colour);
}

/** Replace one three-shade key with the three shades of a picked colour. */
function swapShades(svg, keys, colour) {
  if (!colour) return svg;
  let out = swap(svg, keys.front, colour);
  out = swap(out, keys.top, lighten(colour, SHADE_LIGHTEN));
  return swap(out, keys.side, darken(colour, SHADE_DARKEN));
}

/**
 * Recolour block art: the part's own colour and the skin inside it, three
 * shades each. A null colour leaves that key's art as drawn.
 * @param {string} svg
 * @param {string | null} main colour for MAIN_KEYS
 * @param {string | null} skin colour for SKIN_KEYS
 * @returns {string}
 */
export function recolourBlock(svg, main, skin) {
  return swapShades(swapShades(svg, MAIN_KEYS, main), SKIN_KEYS, skin);
}

/**
 * The pack item to draw for a slot: the character's choice (or the slot's
 * default), switched to its expression variant when the pack has one.
 * Same rules as modernPartRef, with this style's expressive slots.
 * @param {object} pack pack index
 * @param {object} character
 * @param {string} slot
 * @param {string | null} expression
 * @returns {string | null} "<pack>/<item>"
 */
export function blockworldPartRef(pack, character, slot, expression) {
  if (!BLOCKWORLD_EXPRESSIVE.includes(slot)) {
    // No face in this slot: the expression never reaches it.
    return modernPartRef(pack, character, slot, null);
  }
  const itemOf = (id) => pack.items.find((i) => i.id === id && i.kind === 'part' && i.slot === slot);
  const chosen = character.parts && character.parts[slot];
  let base = chosen ? String(chosen).split('/')[1] : null;
  if (!base || !itemOf(base)) {
    const fallback = pack.items.find((i) => i.kind === 'part' && i.slot === slot && i.tags.includes('default'));
    base = fallback ? fallback.id : null;
  }
  if (!base) return null;
  if (expression && expression !== 'happy' && itemOf(`${base}-${expression}`)) {
    return `${pack.id}/${base}-${expression}`;
  }
  return `${pack.id}/${base}`;
}

/**
 * Every layer to draw, back to front. A part the pack marks as not
 * recolourable (the creatures' bodies and faces) keeps its own colours.
 * @returns {{ slot: string, ref: string, colour: string | null }[]}
 */
export function blockworldLayers(pack, character, expression) {
  const colours = character.colors || {};
  const out = [];
  for (const slot of BLOCKWORLD_SLOTS) {
    const ref = blockworldPartRef(pack, character, slot, expression);
    if (!ref) continue;
    const item = pack.items.find((i) => i.id === ref.split('/')[1] && i.kind === 'part' && i.slot === slot);
    const key = BLOCKWORLD_SLOT_COLOURS[slot];
    const recolourable = !item || item.recolourable !== false;
    out.push({ slot, ref, colour: key && recolourable ? (colours[key] || null) : null });
  }
  return out;
}

/** Default parts, by slot. */
export const BLOCKWORLD_DEFAULT_PARTS = Object.freeze({
  'hair-back': 'hair-back-none', back: 'back-none', legs: 'legs-explorer', shoes: 'shoes-explorer',
  body: 'body-explorer', arms: 'arms-explorer', neck: 'neck-explorer', head: 'head-explorer',
  eyes: 'eyes-explorer', mouth: 'mouth-explorer', 'hair-front': 'hair-front-explorer',
  hat: 'hat-none', accessory: 'accessory-none', held: 'held-none',
});

/** The default parts as "<pack>/<item>" refs. */
export function blockworldDefaultParts() {
  const parts = {};
  for (const slot of BLOCKWORLD_SLOTS) parts[slot] = `${BLOCKWORLD_PACK}/${BLOCKWORLD_DEFAULT_PARTS[slot]}`;
  return parts;
}

/**
 * A fresh block-world character (a person, ready to be built on).
 * @param {string} id
 */
export function blankBlockworld(id) {
  return {
    id,
    name: '',
    style: BLOCKWORLD_STYLE,
    parts: blockworldDefaultParts(),
    colors: {
      skin: BLOCKWORLD_SWATCHES.skin[2], hair: BLOCKWORLD_SWATCHES.hair[2],
      shirt: BLOCKWORLD_SWATCHES.shirt[0], pants: BLOCKWORLD_SWATCHES.pants[0],
      shoes: BLOCKWORLD_SWATCHES.shoes[0], hat: BLOCKWORLD_SWATCHES.hat[0],
    },
  };
}

/** True when the character's body is a creature (body-fox, body-golem, body-dragon). */
export function isCreature(character) {
  const body = character && character.parts && character.parts.body;
  if (!body) return false;
  return CREATURES.includes(String(body).split('/')[1].replace('body-', ''));
}

/** A person built from the pack: every slot gets its own <kind> item. */
function personParts(kinds) {
  const parts = {};
  for (const slot of BLOCKWORLD_SLOTS) {
    const kind = kinds[slot] || 'none';
    parts[slot] = `${BLOCKWORLD_PACK}/${slot}-${kind}`;
  }
  return parts;
}

/** A creature: its body and eyes are the whole figure, every other slot empty. */
function creatureParts(kind) {
  const parts = {};
  for (const slot of BLOCKWORLD_SLOTS) parts[slot] = `${BLOCKWORLD_PACK}/${slot}-none`;
  parts.body = `${BLOCKWORLD_PACK}/body-${kind}`;
  parts.eyes = `${BLOCKWORLD_PACK}/eyes-${kind}`;
  return parts;
}

/** The six ready-made characters, in library order. */
export function blockworldPresets() {
  const fresh = blankBlockworld('char_bw_unused').colors;
  const explorer = { back: 'explorer', legs: 'explorer', shoes: 'explorer', body: 'explorer', arms: 'explorer', neck: 'explorer', head: 'explorer', eyes: 'explorer', mouth: 'explorer', 'hair-front': 'explorer', hat: 'explorer', held: 'explorer' };
  return [
    {
      id: 'char_bw_tavi',
      name: 'Tavi',
      style: BLOCKWORLD_STYLE,
      parts: personParts(explorer),
      // Tavi's own colours from the sample sheet.
      colors: { skin: '#dfa378', hair: '#804b3b', shirt: '#dd725e', pants: '#77866a', shoes: '#413c4d', hat: '#f4deb2' },
    },
    {
      id: 'char_bw_nira',
      name: 'Nira',
      style: BLOCKWORLD_STYLE,
      parts: personParts({
        'hair-back': 'builder', legs: 'builder', shoes: 'builder', body: 'builder', arms: 'builder',
        neck: 'explorer', head: 'explorer', eyes: 'explorer', mouth: 'explorer', 'hair-front': 'builder',
        accessory: 'builder', held: 'builder',
      }),
      colors: { skin: '#946348', hair: '#66516d', shirt: '#64b5bd', pants: '#64b5bd', shoes: '#413c4d', hat: '#dd725e' },
    },
    {
      id: 'char_bw_bonto',
      name: 'Bonto',
      style: BLOCKWORLD_STYLE,
      parts: personParts({
        legs: 'trader', shoes: 'trader', body: 'trader', arms: 'trader', head: 'trader',
        'hair-front': 'trader', hat: 'trader', held: 'trader',
      }),
      colors: { skin: '#edbd91', hair: '#c9b28e', shirt: '#a495c5', pants: '#66516d', shoes: '#413c4d', hat: '#66516d' },
    },
    { id: 'char_bw_pipglint', name: 'Pipglint', style: BLOCKWORLD_STYLE, parts: creatureParts('fox'), colors: { ...fresh } },
    { id: 'char_bw_wickmoss', name: 'Wickmoss', style: BLOCKWORLD_STYLE, parts: creatureParts('golem'), colors: { ...fresh } },
    { id: 'char_bw_prismback', name: 'Prismback', style: BLOCKWORLD_STYLE, parts: creatureParts('dragon'), colors: { ...fresh } },
  ];
}

// A block-world figure fills its 300 x 900 frame the same way a modern kid
// does, so the modern box, ink height and placed size all apply unchanged.
export { modernBox, MODERN_PLACE, MODERN_SLOTS };
