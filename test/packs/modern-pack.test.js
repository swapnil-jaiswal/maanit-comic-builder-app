import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { validatePackIndex, PART_SLOTS, PACK_STYLES } from '../../src/assets/packIndex.js';
import { sanitizeSvg } from '../../src/assets/sanitizeSvg.js';
import { CHARACTER_STYLES, PART_SLOTS as COMIC_SLOTS } from '../../src/format/comic.js';

const dir = new URL('../../public/packs/modern-basic/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dir), 'utf8');
const pack = JSON.parse(read('pack.json'));

const { window } = new JSDOM('');
const env = {
  parse: (text) => new window.DOMParser().parseFromString(text, 'image/svg+xml'),
  serialize: (node) => new window.XMLSerializer().serializeToString(node),
};
const elementNames = (doc) => [...doc.getElementsByTagName('*')].map((el) => el.localName.toLowerCase());

const MODERN_SLOTS = ['hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head', 'eyes', 'eyebrows', 'nose', 'mouth', 'hair-front', 'glasses'];
const HAIR = ['straight', 'wavy', 'curly', 'coily', 'braids', 'crop'];
const BASE_IDS = [
  ...HAIR.map((h) => `hair-back-${h}`), ...HAIR.map((h) => `hair-front-${h}`),
  'body-kid', 'bottoms-trousers', 'bottoms-skirt', 'shoes-trainers', 'shirt-tee', 'shirt-stripe', 'ears-kid',
  'head-round', 'head-oval', 'eyes-round', 'eyes-almond', 'eyebrows-soft', 'nose-button', 'nose-wider',
  'mouth-thin', 'mouth-full', 'glasses-none', 'glasses-round',
];
const EXPRESSIONS = ['sad', 'angry', 'surprised'];
const VARIANT_IDS = ['eyes-round', 'eyes-almond', 'eyebrows-soft', 'mouth-thin', 'mouth-full'].flatMap((b) => EXPRESSIONS.map((e) => `${b}-${e}`));
const DEFAULTS = ['hair-back-crop', 'body-kid', 'bottoms-trousers', 'shoes-trainers', 'shirt-tee', 'ears-kid', 'head-round',
  'eyes-round', 'eyebrows-soft', 'nose-button', 'mouth-thin', 'hair-front-crop', 'glasses-none'];
const RECOLOURABLE_SLOTS = ['hair-back', 'body', 'bottoms', 'shoes', 'shirt', 'ears', 'head', 'eyebrows', 'hair-front'];
const SAMPLE_SKINS = ['#f7dac6', '#efc7a0', '#dba77c', '#c08558', '#9b623c', '#66402a'];
const SAMPLE_HAIR = ['#c2502a', '#211c1f', '#e9c46a', '#7b4a28', '#3f2a1d'];
const slotOf = (id) => MODERN_SLOTS.filter((s) => id.startsWith(`${s}-`)).sort((a, b) => b.length - a.length)[0];
const byId = Object.fromEntries(pack.items.map((i) => [i.id, i]));

describe('the format knows the modern style', () => {
  it('adds the style and the 13 slots and keeps the old ones', () => {
    expect(PACK_STYLES).toEqual(['blocky', 'cartoon', 'modern', 'blockworld', 'shaded', 'any']);
    expect(CHARACTER_STYLES).toEqual(['blocky', 'cartoon', 'picture', 'modern', 'blockworld']);
    const slots = ['head', 'eyes', 'mouth', 'body', 'legs', 'accessory',
      'hair-back', 'bottoms', 'shoes', 'shirt', 'ears', 'eyebrows', 'nose', 'hair-front', 'glasses',
      'back', 'arms', 'neck', 'hat', 'held'];
    expect([...PART_SLOTS]).toEqual(slots);
    expect([...COMIC_SLOTS]).toEqual(slots);
  });
});

describe('modern-basic pack', () => {
  it('has a valid index for the modern style', () => {
    expect(validatePackIndex(pack)).toEqual({ ok: true, errors: [] });
    expect(pack.id).toBe('modern-basic');
    expect(pack.style).toBe('modern');
    expect(pack.licence.id).toBe('CC0-1.0');
  });

  it('lists exactly the agreed parts, each 300 x 900 in the slot its id starts with', () => {
    expect(pack.items.map((i) => i.id).sort()).toEqual([...BASE_IDS, ...VARIANT_IDS].sort());
    for (const i of pack.items) {
      expect(i.kind, i.id).toBe('part');
      expect(i.slot, i.id).toBe(slotOf(i.id));
      expect(i.file, i.id).toBe(`${i.id}.svg`);
      expect([i.width, i.height], i.id).toEqual([300, 900]);
      expect(i.recolourable, i.id).toBe(RECOLOURABLE_SLOTS.includes(i.slot));
    }
  });

  it('has one default per slot and tags the expressions', () => {
    for (const slot of MODERN_SLOTS) {
      expect(pack.items.filter((i) => i.slot === slot && i.tags.includes('default')).map((i) => i.id)).toEqual([DEFAULTS[MODERN_SLOTS.indexOf(slot)]]);
    }
    for (const id of VARIANT_IDS) expect(byId[id].tags).toEqual([id.split('-').pop()]);
    for (const id of ['eyes-round', 'eyes-almond', 'eyebrows-soft', 'mouth-thin', 'mouth-full']) expect(byId[id].tags).toContain('happy');
    for (const h of HAIR) {
      expect(byId[`hair-front-${h}`].tags).toContain(h);
      expect(byId[`hair-back-${h}`].tags).toContain(h);
    }
  });

  it('base art: small 300 x 900 SVGs that sanitising does not change', () => {
    for (const id of BASE_IDS) {
      const svg = read(`${id}.svg`);
      expect(Buffer.byteLength(svg, 'utf8'), id).toBeLessThan(12 * 1024);
      expect(svg, id).toMatch(/^<svg [^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg, id).toContain('viewBox="0 0 300 900"');
      expect(svg, id).not.toMatch(/script|href|on[a-z]+=|transform="translate\((?!0[ ,]0\))/i);
      const before = elementNames(env.parse(svg));
      expect(before[0]).toBe('svg');
      expect(elementNames(env.parse(sanitizeSvg(svg, env))), id).toEqual(before);
    }
  });

  it('base art uses the colour keys instead of the sample kids\' colours', () => {
    for (const id of BASE_IDS) {
      const svg = read(`${id}.svg`).toLowerCase();
      for (const c of SAMPLE_SKINS) expect(svg, `${id} has skin ${c}`).not.toContain(c);
      if (byId[id].recolourable && !['glasses-none'].includes(id) && !id.startsWith('hair-back-')) {
        expect(svg, `${id} needs #ff00ff`).toContain('#ff00ff');
      }
      if (!byId[id].recolourable) expect(svg, `${id} must not use #ff00ff`).not.toContain('#ff00ff');
      if (id.startsWith('hair-') || id.startsWith('eyebrows-')) for (const c of SAMPLE_HAIR) expect(svg, `${id} has hair ${c}`).not.toContain(c);
    }
    for (const id of ['body-kid', 'ears-kid', 'head-round', 'head-oval']) expect(read(`${id}.svg`).toLowerCase()).toContain('#ff00ff');
    expect(read('shirt-tee.svg').toLowerCase()).toContain('#00ffff'); // the neckline shows skin
  });

  it('keeps a build script and the approved sample it reads', () => {
    expect(existsSync(new URL('../../scripts/modern-pack/extract.mjs', import.meta.url))).toBe(true);
    expect(existsSync(new URL('../../scripts/modern-pack/modern-sample2.svg', import.meta.url))).toBe(true);
  });
});
