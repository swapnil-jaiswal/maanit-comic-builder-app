import { describe, it, expect } from 'vitest';
import {
  BLOCKWORLD_GROUPS, BLOCKWORLD_COLOUR_KEYS, BLOCKWORLD_COLOUR_LABELS,
  applyBlockworldOption, blockworldOptionValue, canEditBlockworld,
} from '../../src/packages/characters/blockworldOptions.js';

/** The agreed 48 base part ids of the blockworld-basic pack. */
const BASE_IDS = [
  'hair-back-none', 'hair-back-builder',
  'back-none', 'back-explorer',
  'legs-none', 'legs-explorer', 'legs-builder', 'legs-trader',
  'shoes-none', 'shoes-explorer', 'shoes-builder', 'shoes-trader',
  'body-explorer', 'body-builder', 'body-trader', 'body-fox', 'body-golem', 'body-dragon',
  'arms-none', 'arms-explorer', 'arms-builder', 'arms-trader',
  'neck-none', 'neck-explorer',
  'head-none', 'head-explorer', 'head-trader',
  'eyes-none', 'eyes-explorer', 'eyes-fox', 'eyes-golem', 'eyes-dragon',
  'mouth-none', 'mouth-explorer',
  'hair-front-none', 'hair-front-explorer', 'hair-front-builder', 'hair-front-trader',
  'hat-none', 'hat-explorer', 'hat-trader',
  'accessory-none', 'accessory-builder', 'accessory-trader',
  'held-none', 'held-explorer', 'held-builder', 'held-trader',
];

/** Which layers a group writes (the agreed item ids follow "<slot>-<value>"). */
const GROUP_SLOTS = {
  hair: ['hair-front'],
  buns: ['hair-back'],
  head: ['head'],
  top: ['body', 'arms'],
  bottoms: ['legs'],
  shoes: ['shoes'],
  hat: ['hat'],
  backpack: ['back'],
  belt: ['accessory'],
  held: ['held'],
};

const VALUES = {
  hair: ['explorer', 'builder', 'trader', 'none'],
  buns: ['builder', 'none'],
  head: ['explorer', 'trader'],
  top: ['explorer', 'builder', 'trader'],
  bottoms: ['explorer', 'builder', 'trader'],
  shoes: ['explorer', 'builder', 'trader'],
  hat: ['none', 'trader'],
  backpack: ['none', 'explorer'],
  belt: ['none', 'builder', 'trader'],
  held: ['none', 'explorer', 'builder', 'trader'],
};

const LABELS = {
  hair: ['Spiky', 'Short', 'Side tufts', 'None'],
  buns: ['Buns', 'No buns'],
  head: ['Plain', 'Big nose'],
  top: ['Jacket', 'Overalls', 'Coat'],
  bottoms: ['Explorer', 'Builder', 'Trader'],
  shoes: ['Explorer', 'Builder', 'Trader'],
  hat: ['No hat', 'Trader hat'],
  backpack: ['No backpack', 'Backpack'],
  belt: ['No belt', 'Tool belt', 'Apron'],
  held: ['Nothing', 'Rolled map', 'Mallet', 'Ticket'],
};

/** Nira, the builder preset: a person, all defaults, nothing odd about her. */
const kid = () => ({
  id: 'char_k',
  name: 'K',
  style: 'blockworld',
  parts: {
    'hair-back': 'blockworld-basic/hair-back-none',
    back: 'blockworld-basic/back-none',
    legs: 'blockworld-basic/legs-explorer',
    shoes: 'blockworld-basic/shoes-explorer',
    body: 'blockworld-basic/body-explorer',
    arms: 'blockworld-basic/arms-explorer',
    neck: 'blockworld-basic/neck-explorer',
    head: 'blockworld-basic/head-explorer',
    eyes: 'blockworld-basic/eyes-explorer',
    mouth: 'blockworld-basic/mouth-explorer',
    'hair-front': 'blockworld-basic/hair-front-explorer',
    hat: 'blockworld-basic/hat-none',
    accessory: 'blockworld-basic/accessory-none',
    held: 'blockworld-basic/held-none',
  },
  colors: { skin: '#e0b184', hair: '#4a2c1d', shirt: '#2bb3a3', pants: '#34495e', shoes: '#e84a5f', hat: '#212121' },
});

const emojiCount = (label) => (label.match(/\p{Extended_Pictographic}/gu) || []).length;

describe('block-world builder options', () => {
  it('offers the agreed groups, labels and values in display order', () => {
    expect(BLOCKWORLD_GROUPS.map((g) => g.key)).toEqual([
      'hair', 'buns', 'head', 'top', 'bottoms', 'shoes', 'hat', 'backpack', 'belt', 'held',
    ]);
    expect(BLOCKWORLD_GROUPS.map((g) => g.label)).toEqual([
      '💇 Hair', '🎀 Buns', '🙂 Face', '🧥 Top', '👖 Legs', '🥾 Boots',
      '🎩 Hat', '🎒 Backpack', '🧰 Belt', '✋ Holding',
    ]);
    const values = Object.fromEntries(BLOCKWORLD_GROUPS.map((g) => [g.key, g.options.map((o) => o.value)]));
    expect(values).toEqual(VALUES);
    const labels = Object.fromEntries(BLOCKWORLD_GROUPS.map((g) => [g.key, g.options.map((o) => o.label)]));
    expect(labels).toEqual(LABELS);
  });

  it('has one emoji per row and short, non-empty option labels', () => {
    for (const group of BLOCKWORLD_GROUPS) {
      expect(emojiCount(group.label)).toBe(1);
      expect(group.options.length).toBeGreaterThan(0);
      for (const option of group.options) {
        expect(option.label.length).toBeGreaterThan(0);
        expect(option.label.length).toBeLessThanOrEqual(14);
      }
    }
  });

  it('only names parts in the agreed 48', () => {
    expect(BASE_IDS.length).toBe(48);
    for (const group of BLOCKWORLD_GROUPS) {
      for (const option of group.options) {
        for (const slot of GROUP_SLOTS[group.key]) {
          expect(BASE_IDS).toContain(`${slot}-${option.value}`);
        }
      }
    }
  });

  it('round-trips every option without changing the character it was given', () => {
    for (const group of BLOCKWORLD_GROUPS) {
      for (const option of group.options) {
        const before = kid();
        const after = applyBlockworldOption(before, group.key, option.value);
        expect(blockworldOptionValue(after, group.key)).toBe(option.value);
        for (const [slot, ref] of Object.entries(before.parts)) {
          expect(before.parts[slot]).toBe(ref);
          expect(BASE_IDS).toContain(after.parts[slot].replace('blockworld-basic/', ''));
        }
        expect(after.colors).toEqual(before.colors);
      }
    }
    expect(blockworldOptionValue(kid(), 'hair')).toBe('explorer');
    expect(blockworldOptionValue(kid(), 'buns')).toBe('none');
    expect(blockworldOptionValue(kid(), 'hat')).toBe('none');
    expect(blockworldOptionValue(kid(), 'held')).toBe('none');
  });

  it('sets the top as body and arms together, and the hair as the front only', () => {
    const after = applyBlockworldOption(kid(), 'top', 'trader');
    expect(after.parts.body).toBe('blockworld-basic/body-trader');
    expect(after.parts.arms).toBe('blockworld-basic/arms-trader');
    const hair = applyBlockworldOption(kid(), 'hair', 'builder');
    expect(hair.parts['hair-front']).toBe('blockworld-basic/hair-front-builder');
    expect(hair.parts['hair-back']).toBe('blockworld-basic/hair-back-none');
    const buns = applyBlockworldOption(kid(), 'buns', 'builder');
    expect(buns.parts['hair-back']).toBe('blockworld-basic/hair-back-builder');
    expect(buns.parts['hair-front']).toBe('blockworld-basic/hair-front-explorer');
  });

  it('refuses unknown keys and values', () => {
    expect(() => applyBlockworldOption(kid(), 'cape', 'none')).toThrow();
    expect(() => applyBlockworldOption(kid(), 'hair', 'mohawk')).toThrow();
    expect(() => blockworldOptionValue(kid(), 'cape')).toThrow();
  });

  it('lets people be edited and leaves the pets and monsters alone', () => {
    expect(canEditBlockworld(kid())).toBe(true);
    for (const creature of ['fox', 'golem', 'dragon']) {
      const pet = kid();
      pet.parts.body = `blockworld-basic/body-${creature}`;
      expect(canEditBlockworld(pet)).toBe(false);
    }
  });

  it('names the six colour rows', () => {
    expect([...BLOCKWORLD_COLOUR_KEYS]).toEqual(['skin', 'hair', 'shirt', 'pants', 'shoes', 'hat']);
    expect(BLOCKWORLD_COLOUR_LABELS).toEqual({
      skin: 'Skin', hair: 'Hair', shirt: 'Top', pants: 'Bottom', shoes: 'Shoes', hat: 'Hat',
    });
  });
});
