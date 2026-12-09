// @vitest-environment jsdom
/**
 * A picture sticker's sprite is named after its picture (piece "wire", point 5).
 *
 * Two stickers of the child's own can have the same box and the same turn and
 * still show two different pictures. The sprite cache, and the picture table a
 * published cartoon holds, are keyed by name, so the name must carry the
 * picture's hash: one drawn picture must never stand in for another.
 *
 * The page renderers are stood in for, as in rotate-sprites.test.js: the point
 * is the cache name, not Fabric.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../src/canvas/page.js', () => ({
  renderContext: () => ({}),
  buildObject: vi.fn(async (object) => ({ object })),
}));

const { artTurnKey } = await import('../../src/packages/flipbook/sprites.js');
const { createObject } = await import('../../src/format/comic.js');

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describe('artTurnKey for the child\'s own stickers', () => {
  it('names the picture, so two stickers never share one drawn picture', () => {
    const a = artTurnKey(createObject('sticker', { assetHash: HASH_A }));
    const b = artTurnKey(createObject('sticker', { assetHash: HASH_B }));
    expect(a).toBe(`#${HASH_A}`);
    expect(b).toBe(`#${HASH_B}`);
    expect(a).not.toBe(b);
  });

  it('carries the turns and the picture together', () => {
    expect(artTurnKey({ type: 'sticker', assetHash: HASH_A, turnY: 30, tipX: -15 }))
      .toBe(`@t30x-15#${HASH_A}`);
  });

  it('adds nothing to a pack sticker, so its names are what they were', () => {
    expect(artTurnKey(createObject('sticker', { assetRef: 'blocky-basic/star' }))).toBe('');
    expect(artTurnKey(createObject('sticker', { assetRef: 'blocky-basic/star', turnY: 30 }))).toBe('@t30x0');
  });

  it('is the same for the same picture at the same turn, so nothing is drawn twice', () => {
    const one = createObject('sticker', { assetHash: HASH_A, turnY: 30 });
    const two = createObject('sticker', { assetHash: HASH_A, turnY: 30 });
    expect(artTurnKey(one)).toBe(artTurnKey(two));
  });
});
