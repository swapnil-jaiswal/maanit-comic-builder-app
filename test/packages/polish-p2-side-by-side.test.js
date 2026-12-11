/**
 * Polish P2, item 2: "✅ Use these" stands the character left of centre and the
 * object beside him on the same ground line, at about half his height.
 * Fails on main: src/packages/images/batch.js has no sideBySide().
 *
 * Contract (new, pure, in batch.js):
 *   sideBySide(frame, character, things) -> { character: Box, things: Box[] }
 *   frame: { id, x, y, w, h }; character / things[i]: { width, height } (px)
 *   Box: { x, y, w, h, panelId }
 * batchDialog.js uses it for every panel that gets a character AND objects
 * from one press; a panel with only one of them is placed exactly as today.
 */
import { describe, it, expect } from 'vitest';
import { placeInFrame } from '../../src/core/placeInPanel.js';
import { sideBySide, batchPlan } from '../../src/packages/images/batch.js';

const frame = { id: 'panel-1', x: 100, y: 200, w: 1000, h: 600 };
const hero = { width: 300, height: 600 };
const ball = { width: 200, height: 200 };
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (o, f) => o.x >= f.x && o.y >= f.y && o.x + o.w <= f.x + f.w && o.y + o.h <= f.y + f.h;

describe('sideBySide', () => {
  it('keeps the character at the size it has alone, left of the panel centre', () => {
    const out = sideBySide(frame, hero, [ball]);
    const alone = placeInFrame('character', hero.width, hero.height, frame);
    expect(out.character.h).toBe(alone.h);
    expect(out.character.w).toBe(alone.w);
    expect(out.character.x + out.character.w / 2).toBeLessThan(frame.x + frame.w / 2);
    expect(out.character.panelId).toBe('panel-1');
  });

  it('stands the object beside the character, on the same ground line, at about half his height', () => {
    const out = sideBySide(frame, hero, [ball]);
    const [thing] = out.things;
    expect(overlap(out.character, thing)).toBe(false);
    expect(thing.x).toBeGreaterThanOrEqual(out.character.x + out.character.w);
    expect(Math.abs((thing.y + thing.h) - (out.character.y + out.character.h))).toBeLessThanOrEqual(1);
    expect(thing.h / out.character.h).toBeGreaterThanOrEqual(0.45);
    expect(thing.h / out.character.h).toBeLessThanOrEqual(0.55);
    // Shape kept.
    expect(Math.abs(thing.w / thing.h - ball.width / ball.height)).toBeLessThan(0.02);
    expect(within(thing, frame)).toBe(true);
    expect(within(out.character, frame)).toBe(true);
    expect(thing.panelId).toBe('panel-1');
  });

  it('puts two objects side by side too, none on another, all in the panel', () => {
    const out = sideBySide(frame, hero, [ball, { width: 400, height: 200 }]);
    const boxes = [out.character, ...out.things];
    for (let i = 0; i < boxes.length; i += 1) {
      expect(within(boxes[i], frame)).toBe(true);
      for (let j = i + 1; j < boxes.length; j += 1) expect(overlap(boxes[i], boxes[j])).toBe(false);
    }
  });

  it('shrinks the objects rather than leave the panel when it is narrow', () => {
    const narrow = { id: 'p', x: 0, y: 0, w: 400, h: 600 };
    const out = sideBySide(narrow, hero, [{ width: 600, height: 200 }]);
    expect(within(out.things[0], narrow)).toBe(true);
    expect(overlap(out.character, out.things[0])).toBe(false);
  });

  it('leaves batchPlan as it is', () => {
    const frames = [frame];
    const plan = batchPlan([{ kind: 'character' }, { kind: 'object' }], frames, { objectFrame: frame });
    expect(plan.map((l) => l.kind)).toEqual(['character', 'object']);
    expect(plan[0].frame).toBe(frame);
    expect(plan[1].frame).toBe(frame);
  });
});

// Reviewed failures (Opus, Sol): a box must never be committed outside the
// panel. Gaps close up first, then the row (character and things together)
// shrinks; a panel too narrow for that takes the alone placement instead.
describe('sideBySide never leaves the panel', () => {
  const allInside = (f, boxes) => boxes.every((box) => within(box, f));

  it('fits a row in a narrow 300x900 panel, every box inside it', () => {
    const narrow = { id: 'p', x: 0, y: 0, w: 300, h: 900 };
    for (const thing of [{ width: 200, height: 200 }, { width: 600, height: 200 }, { width: 80, height: 400 }]) {
      const out = sideBySide(narrow, { width: 300, height: 600 }, [thing]);
      expect(allInside(narrow, [out.character, ...out.things])).toBe(true);
      expect(out.things[0].x).toBeGreaterThanOrEqual(out.character.x + out.character.w);
      expect(out.things[0].h / out.character.h).toBeGreaterThanOrEqual(0.4);
      expect(out.things[0].h / out.character.h).toBeLessThanOrEqual(0.6);
    }
  });

  it('keeps a 1000x800 character and his object inside a 560x500 panel, at 0.4-0.6 of him', () => {
    const small = { id: 'p', x: 0, y: 0, w: 560, h: 500 };
    const out = sideBySide(small, { width: 1000, height: 800 }, [{ width: 200, height: 200 }]);
    expect(allInside(small, [out.character, ...out.things])).toBe(true);
    expect(out.things[0].h / out.character.h).toBeGreaterThanOrEqual(0.45);
    expect(out.things[0].h / out.character.h).toBeLessThanOrEqual(0.55);
    expect(Math.abs((out.things[0].y + out.things[0].h) - (out.character.y + out.character.h))).toBeLessThanOrEqual(1);
  });

  it('puts 8 objects in (30,30,100,600) back inside the panel, never outside it (Sol)', () => {
    const sliver = { id: 'p', x: 30, y: 30, w: 100, h: 600 };
    const eight = Array.from({ length: 8 }, () => ({ width: 200, height: 200 }));
    const out = sideBySide(sliver, { width: 300, height: 600 }, eight);
    expect(out.things).toHaveLength(8);
    expect(allInside(sliver, [out.character, ...out.things])).toBe(true);
    // Too narrow for a row: the alone placement, which placeInFrame owns.
    const alone = placeInFrame('object', 200, 200, sliver);
    expect(out.things[0]).toEqual(alone);
  });

  it('closes the gaps before it shrinks the character', () => {
    const wide = { id: 'p', x: 0, y: 0, w: 1000, h: 600 };
    const out = sideBySide(wide, hero, [ball]);
    // Wide enough at its full size: nothing shrinks.
    expect(out.character.h).toBe(placeInFrame('character', hero.width, hero.height, wide).h);
    expect(out.things[0].h / out.character.h).toBeGreaterThanOrEqual(0.45);
    expect(allInside(wide, [out.character, ...out.things])).toBe(true);
  });
});
