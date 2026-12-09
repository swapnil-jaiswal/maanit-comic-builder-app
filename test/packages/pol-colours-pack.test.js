/**
 * The 3-D pack's own colours (piece "colours").
 *
 * Every sticker in public/packs/shaded-stickers/pack.json carries an optional
 * `colour` in its item: the colour a newly placed sticker starts in ("Original
 * colour"). The field is checked by the pack index validator like any other,
 * so these tests read the real pack off disk rather than a stand-in.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { validatePackIndex } from '../../src/assets/packIndex.js';

const PACK_PATH = 'public/packs/shaded-stickers/pack.json';
const HEX_RE = /^#[0-9a-f]{6}$/i;

/** The pack index as the loader would have parsed it. */
function readPack() {
  return JSON.parse(readFileSync(PACK_PATH, 'utf8'));
}

/** One item of the real pack, by id. */
function item(id) {
  const found = readPack().items.find((i) => i.id === id);
  if (!found) throw new Error(`"${id}" is not in the 3-D pack`);
  return found;
}

/** How far apart two #rrggbb colours are, as a plain number. */
function apart(a, b) {
  const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  return Math.abs(ar - br) + Math.abs(ag - bg) + Math.abs(ab - bb);
}

describe('the colour each 3-D sticker starts in', () => {
  it('gives every one of the 48 stickers a #rrggbb colour the format accepts', () => {
    const pack = readPack();
    const { ok, errors } = validatePackIndex(pack);
    expect(errors).toEqual([]);
    expect(ok).toBe(true);
    expect(pack.items).toHaveLength(48);

    for (const one of pack.items) {
      expect(one.colour, `${one.id} has no colour`).toBeTruthy();
      expect(one.colour, one.id).toMatch(HEX_RE);
      // The colour is what the art is drawn in, so it can never be the recolour
      // key the SVGs use to mark the body (#ff00ff): that would draw nothing.
      expect(one.colour.toLowerCase(), one.id).not.toBe('#ff00ff');
    }
  });

  it('keeps the cat and the fox clearly different', () => {
    const cat = item('shaded-cat').colour;
    const fox = item('shaded-fox').colour;
    // Grey against orange: far enough apart to read as two animals at a glance.
    expect(apart(cat, fox)).toBeGreaterThan(120);
    const [catR, catG, catB] = [1, 3, 5].map((at) => parseInt(cat.slice(at, at + 2), 16));
    const [foxR, foxG, foxB] = [1, 3, 5].map((at) => parseInt(fox.slice(at, at + 2), 16));
    // A grey is its own three channels close together; an orange is not.
    expect(Math.max(catR, catG, catB) - Math.min(catR, catG, catB)).toBeLessThan(40);
    expect(foxR).toBeGreaterThan(foxG);
    expect(foxG).toBeGreaterThan(foxB);
  });

  it('gives every group of eight its own spread of colours', () => {
    const pack = readPack();
    const groups = new Map();
    for (const one of pack.items) {
      const tag = one.tags[1];
      if (!groups.has(tag)) groups.set(tag, []);
      groups.get(tag).push(one.colour);
    }
    expect([...groups.keys()]).toEqual(['animals', 'food', 'vehicles', 'space', 'nature', 'effects']);
    for (const [tag, colours] of groups) {
      expect(colours, tag).toHaveLength(8);
      // A group is not one flat colour.
      expect(new Set(colours).size, tag).toBeGreaterThan(3);
    }
  });

  it('refuses a colour that is not #rrggbb, and allows the field to be left out', () => {
    const bad = (colour) => {
      const pack = readPack();
      pack.items[0] = { ...pack.items[0], colour };
      return validatePackIndex(pack).errors;
    };
    for (const colour of ['orange', '#ff00f', 'ff00ff', '#ff00ffff', '', 42, null]) {
      expect(bad(colour).some((e) => e.startsWith('items[0].colour')), String(colour)).toBe(true);
    }

    // Optional: a pack whose art has no natural colour is still a good pack.
    const pack = readPack();
    const withoutColour = { ...pack.items[0] };
    delete withoutColour.colour;
    pack.items = [withoutColour];
    expect(validatePackIndex(pack).errors).toEqual([]);
  });
});
