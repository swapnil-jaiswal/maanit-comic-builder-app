import { describe, it, expect } from 'vitest';
import {
  MODERN_GROUPS, MODERN_COLOUR_KEYS, MODERN_COLOUR_LABELS, applyModernOption, modernOptionValue,
} from '../../src/packages/characters/modernOptions.js';

const HAIR = ['straight', 'wavy', 'curly', 'coily', 'braids', 'crop'];
const BASE_IDS = [
  ...HAIR.map((h) => `hair-back-${h}`), ...HAIR.map((h) => `hair-front-${h}`),
  'body-kid', 'bottoms-trousers', 'bottoms-skirt', 'shoes-trainers', 'shirt-tee', 'shirt-stripe', 'ears-kid',
  'head-round', 'head-oval', 'eyes-round', 'eyes-almond', 'eyebrows-soft', 'nose-button', 'nose-wider',
  'mouth-thin', 'mouth-full', 'glasses-none', 'glasses-round',
];
const kid = () => ({
  id: 'char_k', name: 'K', style: 'modern',
  parts: {
    'hair-back': 'modern-basic/hair-back-crop', body: 'modern-basic/body-kid', bottoms: 'modern-basic/bottoms-trousers',
    shoes: 'modern-basic/shoes-trainers', shirt: 'modern-basic/shirt-tee', ears: 'modern-basic/ears-kid',
    head: 'modern-basic/head-round', eyes: 'modern-basic/eyes-round', eyebrows: 'modern-basic/eyebrows-soft',
    nose: 'modern-basic/nose-button', mouth: 'modern-basic/mouth-thin', 'hair-front': 'modern-basic/hair-front-crop',
    glasses: 'modern-basic/glasses-none',
  },
  colors: { skin: '#dba77c', hair: '#3f2a1d', shirt: '#2bb3a3', pants: '#34495e', shoes: '#e84a5f' },
});

describe('modern builder options', () => {
  it('offers the agreed groups, labels and values', () => {
    expect(MODERN_GROUPS.map((g) => g.key)).toEqual(['hair', 'head', 'eyes', 'nose', 'mouth', 'glasses', 'shirt', 'bottoms']);
    expect(MODERN_GROUPS.map((g) => g.label)).toEqual(['💇 Hair', '🙂 Face', '👀 Eyes', '👃 Nose', '👄 Lips', '👓 Glasses', '👕 Top', '👖 Bottom']);
    const values = Object.fromEntries(MODERN_GROUPS.map((g) => [g.key, g.options.map((o) => o.value)]));
    expect(values).toEqual({
      hair: HAIR, head: ['round', 'oval'], eyes: ['round', 'almond'], nose: ['button', 'wider'], mouth: ['thin', 'full'],
      glasses: ['none', 'round'], shirt: ['tee', 'stripe'], bottoms: ['trousers', 'skirt'],
    });
    const labels = Object.fromEntries(MODERN_GROUPS.map((g) => [g.key, g.options.map((o) => o.label)]));
    expect(labels.hair).toEqual(['Straight', 'Wavy', 'Curly', 'Coily / afro', 'Braids', 'Short crop']);
    expect(labels.glasses).toEqual(['No glasses', 'Glasses']);
    expect(labels.shirt).toEqual(['T-shirt', 'Stripes']);
    expect(labels.bottoms).toEqual(['Trousers', 'Skirt']);
    expect(labels.mouth).toEqual(['Thin', 'Full']);
  });

  it('hair sets the front and back layers together, without changing the input', () => {
    const before = kid();
    const after = applyModernOption(before, 'hair', 'coily');
    expect(after.parts['hair-front']).toBe('modern-basic/hair-front-coily');
    expect(after.parts['hair-back']).toBe('modern-basic/hair-back-coily');
    expect(before.parts['hair-front']).toBe('modern-basic/hair-front-crop');
    expect(after.colors).toEqual(before.colors);
  });

  it('every option round-trips and names a real base item', () => {
    for (const g of MODERN_GROUPS) for (const o of g.options) {
      const c = applyModernOption(kid(), g.key, o.value);
      expect(modernOptionValue(c, g.key)).toBe(o.value);
      for (const ref of Object.values(c.parts)) expect(BASE_IDS).toContain(ref.replace('modern-basic/', ''));
    }
    expect(modernOptionValue(kid(), 'hair')).toBe('crop');
    expect(modernOptionValue(kid(), 'glasses')).toBe('none');
  });

  it('refuses unknown groups and values', () => {
    expect(() => applyModernOption(kid(), 'hat', 'cap')).toThrow();
    expect(() => applyModernOption(kid(), 'hair', 'mohawk')).toThrow();
  });

  it('names the colour rows', () => {
    expect([...MODERN_COLOUR_KEYS]).toEqual(['skin', 'hair', 'shirt', 'pants', 'shoes']);
    expect(MODERN_COLOUR_LABELS).toEqual({ skin: 'Skin', hair: 'Hair', shirt: 'Top', pants: 'Bottom', shoes: 'Shoes' });
  });
});
