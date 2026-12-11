/** A4: flipbook sprites pass a character's turn and flips. Failing first. */
import { describe, expect, it } from 'vitest';
import { artTurnKey } from '../src/packages/flipbook/sprites.js';

describe('artTurnKey for characters', () => {
  const ch = (p = {}) => ({ type: 'character', characterId: 'c', flipX: false, flipY: false, ...p });
  it('is empty for a flat character, as before', () => {
    expect(artTurnKey(ch())).toBe('');
  });
  it('tells turns, tips and flips apart', () => {
    const k = [ch({ turnY: 15 }), ch({ tipX: 15 }), ch({ flipY: true }), ch({ flipX: true, flipY: true })].map(artTurnKey);
    expect(new Set(k).size).toBe(4);
    for (const key of k) expect(key).not.toBe('');
  });
  it('a sticker key is unchanged', () => {
    expect(artTurnKey({ type: 'sticker', turnY: 15, tipX: 0, flipX: false, flipY: false })).toBe('@t15x0');
  });
});
