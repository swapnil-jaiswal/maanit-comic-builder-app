/** A2: turning and flipping characters in ops.js + turns.js. Failing first. */
import { describe, expect, it } from 'vitest';
import { turnPatch, flipVPatch } from '../src/packages/objects/ops.js';
import { canTurn, flatPatch, lieDownPatch, CHARACTER_TURN_HINT } from '../src/packages/objects/turns.js';

const ch = (p = {}) => ({ id: 'o1', type: 'character', characterId: 'c', x: 0, y: 0, w: 100, h: 200, rotation: 0, flipX: false, flipY: false, locked: false, panelId: null, ...p });

describe('character turns', () => {
  it('turns a character in 15 degree steps, no further than 45, and drops 0', () => {
    expect(turnPatch(ch(), 'turnY', 1)).toEqual({ turnY: 15 });
    expect(turnPatch(ch({ turnY: 45 }), 'turnY', 1)).toBeNull();
    expect(turnPatch(ch({ tipX: -45 }), 'tipX', -1)).toBeNull();
    expect(turnPatch(ch({ turnY: 15 }), 'turnY', -1)).toEqual({ turnY: undefined });
  });
  it('flips a character upside-down; still never a bubble', () => {
    expect(flipVPatch(ch())).toEqual({ flipY: true });
    expect(flipVPatch({ type: 'bubble', flipY: false })).toBeNull();
    expect(flipVPatch({ type: 'image', flipY: false })).toBeNull();
  });
  it('a locked character does not change', () => {
    expect(turnPatch(ch({ locked: true }), 'turnY', 1)).toBeNull();
    expect(flipVPatch(ch({ locked: true }))).toBeNull();
    expect(flatPatch(ch({ locked: true, turnY: 15 }))).toBeNull();
    expect(lieDownPatch(ch({ locked: true }))).toBeNull();
    expect(canTurn(ch({ locked: true }))).toBe(false);
  });
  it('stickers keep their 60 degree limit', () => {
    const st = ch({ type: 'sticker', turnY: 45 });
    expect(turnPatch(st, 'turnY', 1)).toEqual({ turnY: 60 });
  });
  it('flat again takes both off, never saving 0', () => {
    expect(flatPatch(ch({ turnY: 30, tipX: 15 }))).toEqual({ turnY: undefined, tipX: undefined });
    expect(flatPatch(ch())).toBeNull();
  });
  it('lie down is a quarter turn and back, box unchanged', () => {
    expect(lieDownPatch(ch())).toEqual({ rotation: 90 });
    expect(lieDownPatch(ch({ rotation: 90 }))).toEqual({ rotation: 0 });
    expect(lieDownPatch({ ...ch(), type: 'sticker' })).toBeNull();
  });
  it('canTurn: stickers and characters only, and the hint words', () => {
    expect(canTurn(ch())).toBe(true);
    expect(canTurn({ type: 'image', locked: false })).toBe(false);
    expect(CHARACTER_TURN_HINT).toBe('Like tilting a paper cutout.');
    expect(CHARACTER_TURN_HINT).not.toMatch(/3D|other side/);
  });
});
