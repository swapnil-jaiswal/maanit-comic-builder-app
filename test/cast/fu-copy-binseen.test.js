/**
 * A keep-both copy of a cast item starts outside the bin: it carries none of
 * the bin's own stamps, including the time counted in the bin (binSeenMs).
 */
import { describe, it, expect } from 'vitest';
import { keepBothCopy } from '../../src/format/cast.js';

describe('keepBothCopy and the bin', () => {
  it('leaves binnedAt, removedAt and binSeenMs behind', () => {
    const item = {
      castId: 'c1', kind: 'character', name: 'Robo', assets: {},
      binnedAt: '2026-12-01T00:00:00.000Z', removedAt: '2026-12-02T00:00:00.000Z', binSeenMs: 5 * 86400000,
    };
    const copy = keepBothCopy(item, 'from Drive', '2026-12-10T00:00:00.000Z');
    expect(copy.binnedAt).toBeUndefined();
    expect(copy.removedAt).toBeUndefined();
    expect(copy.binSeenMs).toBeUndefined();
    expect(item.binSeenMs).toBe(5 * 86400000);
  });
});
