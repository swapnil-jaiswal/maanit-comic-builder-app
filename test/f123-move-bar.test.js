// @vitest-environment jsdom
/** C5: the Move tiles. Failing first. */
import { describe, expect, it } from 'vitest';
import { movePatch, speedPatch, slidePatch, cameraPatch, buildMoveTiles, MOVE_TEXT } from '../src/packages/objects/moveBar.js';

const o = (p = {}) => ({ id: 'a', type: 'character', locked: false, ...p });

describe('move patches', () => {
  it('sets and clears a move', () => {
    expect(movePatch(o(), 'bob')).toEqual({ move: 'bob' });
    expect(movePatch(o({ move: 'bob', moveSpeed: 'fast' }), '')).toEqual({ move: undefined, moveSpeed: undefined });
    expect(movePatch(o({ locked: true }), 'bob')).toBeNull();
    expect(movePatch(o({ type: 'flipbook' }), 'bob')).toBeNull();
    expect(movePatch(o(), 'dance')).toBeNull();
  });
  it('speed: slow is absent, fast is saved, needs a move', () => {
    expect(speedPatch(o({ move: 'bob' }), 'fast')).toEqual({ moveSpeed: 'fast' });
    expect(speedPatch(o({ move: 'bob', moveSpeed: 'fast' }), 'slow')).toEqual({ moveSpeed: undefined });
    expect(speedPatch(o(), 'fast')).toBeNull();
  });
  it('slide and camera', () => {
    expect(slidePatch(o(), 'left')).toEqual({ slideFrom: 'left' });
    expect(slidePatch(o({ slideFrom: 'left' }), '')).toEqual({ slideFrom: undefined });
    expect(slidePatch(o({ type: 'bubble' }), 'left')).toBeNull();
    expect(cameraPatch(o({ type: 'image' }), true)).toEqual({ camera: 'zoom' });
    expect(cameraPatch(o(), true)).toBeNull();
  });
});

describe('tiles', () => {
  it('No move first, one undo step per press across the selection', () => {
    const calls = [];
    const sel = [o(), o({ id: 'b', type: 'sfx' })];
    const t = buildMoveTiles({ doc: document, selected: () => sel, apply: (fn, label) => calls.push([sel.map(fn), label]), tryIt: () => {} });
    document.body.append(t.element);
    t.refresh();
    const buttons = [...t.element.querySelectorAll('button')];
    const texts = buttons.map((b) => b.textContent.trim());
    expect(texts.some((x) => x.includes(MOVE_TEXT.button))).toBe(true);
    const noMoveIdx = texts.findIndex((x) => x.includes('No move'));
    const bobIdx = texts.findIndex((x) => x.includes('Bob'));
    expect(noMoveIdx).toBeGreaterThanOrEqual(0);
    expect(noMoveIdx).toBeLessThan(bobIdx);
    buttons[bobIdx].click();
    expect(calls.length).toBe(1);
    expect(calls[0][0]).toEqual([{ move: 'bob' }, { move: 'bob' }]);
  });
  it('hides when nothing selected can move', () => {
    const t = buildMoveTiles({ doc: document, selected: () => [o({ type: 'flipbook' })], apply: () => {}, tryIt: () => {} });
    t.refresh();
    expect(t.element.hidden).toBe(true);
  });
});
