import { describe, it, expect } from 'vitest';
import {
  PACK_FORMAT_VERSION,
  PACK_KINDS,
  PART_SLOTS,
  PACK_STYLES,
  ALLOWED_LICENCES,
  validatePackIndex,
  itemsBySlot,
} from '../src/assets/packIndex.js';

/**
 * A pack that passes every rule. Each test clones it and breaks one thing.
 * @returns {object}
 */
function validPack() {
  return {
    formatVersion: 1,
    id: 'blocky-basic',
    name: 'Blocky basics',
    style: 'blocky',
    licence: {
      id: 'CC0-1.0',
      author: 'Comic Studio',
      url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    },
    items: [
      { id: 'head-01', kind: 'part', slot: 'head', file: 'head-01.svg', width: 256, height: 256, tags: ['happy'], recolourable: true },
      { id: 'eyes-01', kind: 'part', slot: 'eyes', file: 'eyes-01.png', width: 256, height: 128, tags: ['open'] },
      { id: 'star-01', kind: 'sticker', file: 'star-01.svg', width: 128, height: 128, tags: ['star'] },
      { id: 'sky-01', kind: 'background', file: 'sky-01.jpg', width: 1600, height: 900, tags: [] },
      { id: 'round-01', kind: 'font', file: 'round-01.woff2', tags: ['round'] },
    ],
  };
}

/** Apply a change to a copy of the valid pack and return its errors. */
function errorsFor(change) {
  const pack = validPack();
  change(pack);
  const result = validatePackIndex(pack);
  expect(result.ok).toBe(false);
  return result.errors;
}

/** True when some error starts with the given path. */
function at(errors, path) {
  return errors.some((e) => e.startsWith(`${path}: `));
}

describe('validatePackIndex', () => {
  it('accepts a valid pack', () => {
    expect(validatePackIndex(validPack())).toEqual({ ok: true, errors: [] });
  });

  it('rejects a non-object', () => {
    expect(validatePackIndex(null).ok).toBe(false);
    expect(validatePackIndex([]).errors).toEqual(['pack: not an object']);
  });

  it('rejects a bad formatVersion', () => {
    const errors = errorsFor((p) => { p.formatVersion = 2; });
    expect(at(errors, 'formatVersion')).toBe(true);
  });

  it('rejects a bad pack id', () => {
    const errors = errorsFor((p) => { p.id = 'Blocky_Basic'; });
    expect(at(errors, 'id')).toBe(true);
  });

  it('rejects an unknown style', () => {
    const errors = errorsFor((p) => { p.style = 'pixel'; });
    expect(at(errors, 'style')).toBe(true);
  });

  it('rejects a licence that is not on the allow-list', () => {
    const errors = errorsFor((p) => { p.licence.id = 'CC-BY-SA-4.0'; });
    expect(at(errors, 'licence.id')).toBe(true);
  });

  it('rejects a missing licence author', () => {
    const errors = errorsFor((p) => { delete p.licence.author; });
    expect(at(errors, 'licence.author')).toBe(true);
  });

  it('rejects an unknown item kind', () => {
    const errors = errorsFor((p) => { p.items[2].kind = 'silhouette'; });
    expect(at(errors, 'items[2].kind')).toBe(true);
  });

  it('rejects a part without a slot', () => {
    const errors = errorsFor((p) => { delete p.items[0].slot; });
    expect(at(errors, 'items[0].slot')).toBe(true);
  });

  it('rejects a slot on a sticker', () => {
    const errors = errorsFor((p) => { p.items[2].slot = 'head'; });
    expect(at(errors, 'items[2].slot')).toBe(true);
  });

  it('rejects a path traversal in file', () => {
    const errors = errorsFor((p) => { p.items[0].file = '../head-01.svg'; });
    expect(at(errors, 'items[0].file')).toBe(true);
  });

  it('rejects a backslash and a leading dot in file', () => {
    let errors = errorsFor((p) => { p.items[0].file = 'art\\head-01.svg'; });
    expect(at(errors, 'items[0].file')).toBe(true);
    errors = errorsFor((p) => { p.items[0].file = '.head-01.svg'; });
    expect(at(errors, 'items[0].file')).toBe(true);
  });

  it('rejects the wrong extension for a font', () => {
    const errors = errorsFor((p) => { p.items[4].file = 'round-01.svg'; });
    expect(at(errors, 'items[4].file')).toBe(true);
  });

  it('rejects an image with a font extension', () => {
    const errors = errorsFor((p) => { p.items[0].file = 'head-01.woff2'; });
    expect(at(errors, 'items[0].file')).toBe(true);
  });

  it('rejects an image that is too big', () => {
    const errors = errorsFor((p) => { p.items[1].width = 2000; });
    expect(at(errors, 'items[1].width')).toBe(true);
  });

  it('rejects a missing or non-positive width', () => {
    let errors = errorsFor((p) => { delete p.items[1].width; });
    expect(at(errors, 'items[1].width')).toBe(true);
    errors = errorsFor((p) => { p.items[1].height = 0; });
    expect(at(errors, 'items[1].height')).toBe(true);
  });

  it('rejects a duplicate item id', () => {
    const errors = errorsFor((p) => { p.items[1].id = 'head-01'; });
    expect(at(errors, 'items[1].id')).toBe(true);
  });

  it('rejects tags that are not lowercase', () => {
    const errors = errorsFor((p) => { p.items[0].tags = ['Happy']; });
    expect(at(errors, 'items[0].tags[0]')).toBe(true);
  });

  it('rejects a recolourable that is not a boolean', () => {
    const errors = errorsFor((p) => { p.items[0].recolourable = 'yes'; });
    expect(at(errors, 'items[0].recolourable')).toBe(true);
  });

  it('collects every error instead of stopping at the first', () => {
    const errors = errorsFor((p) => {
      p.style = 'pixel';
      p.items[0].file = '../head-01.svg';
      p.items[2].slot = 'head';
    });
    expect(errors.length).toBeGreaterThanOrEqual(3);
  });
});

describe('constants', () => {
  it('match the format doc', () => {
    expect(PACK_FORMAT_VERSION).toBe(1);
    expect([...PACK_KINDS]).toEqual(['part', 'sticker', 'background', 'font']);
    expect([...PART_SLOTS]).toEqual(['head', 'eyes', 'mouth', 'body', 'legs', 'accessory', 'hair-back', 'bottoms', 'shoes', 'shirt', 'ears', 'eyebrows', 'nose', 'hair-front', 'glasses', 'back', 'arms', 'neck', 'hat', 'held']);
    expect([...PACK_STYLES]).toEqual(['blocky', 'cartoon', 'modern', 'blockworld', 'shaded', 'any']);
    expect([...ALLOWED_LICENCES]).toEqual(['CC0-1.0', 'CC-BY-4.0', 'OFL-1.1', 'MIT']);
    expect(Object.isFrozen(PART_SLOTS)).toBe(true);
    expect(Object.isFrozen(ALLOWED_LICENCES)).toBe(true);
  });
});

describe('itemsBySlot', () => {
  it('maps every slot to its parts in pack order', () => {
    const pack = {
      items: [
        { id: 'mouth-01', kind: 'part', slot: 'mouth' },
        { id: 'star-01', kind: 'sticker' },
        { id: 'head-01', kind: 'part', slot: 'head' },
        { id: 'head-02', kind: 'part', slot: 'head' },
        { id: 'sky-01', kind: 'background' },
      ],
    };
    const bySlot = itemsBySlot(pack);
    expect(Object.keys(bySlot)).toEqual([...PART_SLOTS]);
    expect(bySlot.head.map((i) => i.id)).toEqual(['head-01', 'head-02']);
    expect(bySlot.mouth.map((i) => i.id)).toEqual(['mouth-01']);
    expect(bySlot.eyes).toEqual([]);
    expect(bySlot.accessory).toEqual([]);
  });

  it('returns empty slots for a pack with no items', () => {
    const bySlot = itemsBySlot({});
    for (const slot of PART_SLOTS) expect(bySlot[slot]).toEqual([]);
  });
});

describe('validatePackIndex hardening', () => {
  const pack = () => ({
    formatVersion: 1,
    id: 'p',
    style: 'any',
    licence: { id: 'CC0-1.0', author: 'A' },
    items: [{ id: 'a', kind: 'sticker', file: 'a.svg', width: 10, height: 10, tags: [] }],
  });

  it('rejects encoded or unusual characters in file names', () => {
    for (const file of ['%2e%2e%2fx.svg', 'x?.svg', 'a#b.png', 'my pic.png', 'x.svg/']) {
      const p = pack();
      p.items[0].file = file;
      expect(validatePackIndex(p).errors.join('\n')).toContain('file');
    }
  });

  it('only allows https licence links', () => {
    const p = pack();
    p.licence.url = 'https://creativecommons.org/publicdomain/zero/1.0/';
    expect(validatePackIndex(p).ok).toBe(true);
    for (const url of ['javascript:alert(1)', 'http://example.com', 'not a url', 5]) {
      p.licence.url = url;
      expect(validatePackIndex(p).errors.join('\n')).toContain('licence.url');
    }
  });

  it('limits the number of items', () => {
    const p = pack();
    p.items = Array.from({ length: 501 }, (_, i) => ({ ...p.items[0], id: `i${i}` }));
    expect(validatePackIndex(p).errors.join('\n')).toContain('more than 500');
  });
});

