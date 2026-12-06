// @vitest-environment jsdom
/**
 * A sticker's box on the page (review finding 4): every sticker used to be
 * added as a 220 x 220 square, so the block-world props — a 59 x 86 sword, a
 * 113 x 93 chest — were stretched to a square. The box is now as wide as
 * before and as tall as the art's own shape.
 *
 * The art's numbers come from the packs themselves, so a prop added to a pack
 * with a new shape is covered without touching this file.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stickerSize, STICKER_WIDTH } from '../../src/packages/characters/index.js';

/** The sticker items of a pack, as the pack file lists them. */
function stickers(packId) {
  // vitest runs from the repository root (its import.meta.url is not a file:).
  const pack = JSON.parse(readFileSync(join(process.cwd(), 'public', 'packs', packId, 'pack.json'), 'utf8'));
  return pack.items.filter((item) => item.kind === 'sticker');
}

describe('a sticker added from the library', () => {
  it('is 220 wide, whatever its art', () => {
    expect(STICKER_WIDTH).toBe(220);
    for (const packId of ['blocky-basic', 'cartoon-basic', 'blockworld-basic']) {
      for (const item of stickers(packId)) {
        expect(stickerSize(item).w, item.id).toBe(220);
      }
    }
  });

  it('is as tall as its own art, so a block-world prop is not stretched', () => {
    const props = stickers('blockworld-basic');
    const sword = props.find((item) => item.id === 'sword');
    const chest = props.find((item) => item.id === 'chest');
    expect(sword).toEqual(expect.objectContaining({ width: 59, height: 86 }));
    expect(chest).toEqual(expect.objectContaining({ width: 113, height: 93 }));
    // 86 * 220 / 59 = 320.7 and 93 * 220 / 113 = 181.1
    expect(stickerSize(sword)).toEqual({ w: 220, h: 321 });
    expect(stickerSize(chest)).toEqual({ w: 220, h: 181 });
    for (const item of props) {
      const box = stickerSize(item);
      expect(box.h / box.w, item.id).toBeCloseTo(item.height / item.width, 2);
    }
  });

  it('leaves the square art square', () => {
    for (const item of stickers('blocky-basic')) {
      expect(stickerSize(item), item.id).toEqual({ w: 220, h: 220 });
    }
  });

  it('falls back to a square when an item carries no box', () => {
    expect(stickerSize({ width: 0, height: 0 })).toEqual({ w: 220, h: 220 });
    expect(stickerSize({})).toEqual({ w: 220, h: 220 });
    expect(stickerSize({ width: 100 })).toEqual({ w: 220, h: 220 });
  });
});
