// @vitest-environment jsdom
/**
 * 🔗 Join (pr19 review, findings 1 and 2).
 *
 *   1. A join only touches the joins its own members are leaving: joining C+D
 *      must leave A+B's band alone, and a group is dropped only when fewer
 *      than 2 bubbles would be left in it (the format wants 2 to 4).
 *   2. A lone selected bubble joins only a bubble near it (within 1.5 x its own
 *      size); a bubble across the page is not a neighbour, so that tap says
 *      "Pick two bubbles to join" and changes nothing.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { bubble, cleanup, make } from './bubbles-toolbar-harness.js';

afterEach(cleanup);

describe('🔗 Join keeps the joins it does not touch', () => {
  it('leaves a join it does not touch alone: joining C+D keeps A+B joined', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const c = bubble({ x: 40, y: 340 });
    const d = bubble({ x: 480, y: 340 });
    a.joinId = 'join_ab';
    b.joinId = 'join_ab';
    const app = make([a, b, c, d]);

    app.editor.select([c.id, d.id]);
    app.tap('.bubbles-join');

    // A and B are a group of their own: the new band did not take them apart.
    expect(app.at(a.id).joinId).toBe('join_ab');
    expect(app.at(b.id).joinId).toBe('join_ab');
    // C and D share one new join, and it is not A+B's.
    expect(app.at(c.id).joinId).toBeTruthy();
    expect(app.at(c.id).joinId).toBe(app.at(d.id).joinId);
    expect(app.at(c.id).joinId).not.toBe('join_ab');
  });

  it('drops the join of a group a member leaves when one bubble would be left', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const c = bubble({ x: 40, y: 340 });
    a.joinId = 'join_ab';
    b.joinId = 'join_ab';
    const app = make([a, b, c]);

    // A leaves A+B for C: B would be alone in join_ab, so its join goes.
    app.editor.select([a.id, c.id]);
    app.tap('.bubbles-join');

    expect(app.at(a.id).joinId).toBe(app.at(c.id).joinId);
    expect(app.at(a.id).joinId).not.toBe('join_ab');
    expect(app.at(b.id).joinId).toBeUndefined();
  });

  it('keeps a group of two that a pair leaves behind, because two still join', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const c = bubble({ x: 40, y: 340 });
    const d = bubble({ x: 480, y: 340 });
    for (const o of [a, b, c, d]) o.joinId = 'join_abcd';
    const app = make([a, b, c, d]);

    app.editor.select([a.id, b.id]);
    app.tap('.bubbles-join');

    expect(app.at(a.id).joinId).toBe(app.at(b.id).joinId);
    expect(app.at(a.id).joinId).not.toBe('join_abcd');
    // C and D are still a pair: 2 to 4 bubbles share a join, so it stands.
    expect(app.at(c.id).joinId).toBe('join_abcd');
    expect(app.at(d.id).joinId).toBe('join_abcd');
  });

  it('one Undo takes the whole join step back', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const c = bubble({ x: 40, y: 340 });
    const d = bubble({ x: 480, y: 340 });
    a.joinId = 'join_ab';
    b.joinId = 'join_ab';
    const app = make([a, b, c, d]);

    app.editor.select([c.id, d.id]);
    app.tap('.bubbles-join');
    expect(app.at(c.id).joinId).toBeTruthy();

    app.editor.stack.undo();

    expect(app.at(c.id).joinId).toBeUndefined();
    expect(app.at(d.id).joinId).toBeUndefined();
    expect(app.at(a.id).joinId).toBe('join_ab');
    expect(app.at(b.id).joinId).toBe('join_ab');
  });
});

describe('🔗 Join only reaches a bubble that is close', () => {
  it('joins a lone bubble to the one beside it', () => {
    const a = bubble({ x: 40, y: 40 });
    // Just below A: their boxes touch, well inside 1.5 x the bubble's size.
    const b = bubble({ x: 40, y: 300 });
    const app = make([a, b]);

    app.editor.select([a.id]);
    app.tap('.bubbles-join');

    expect(app.at(a.id).joinId).toBeTruthy();
    expect(app.at(a.id).joinId).toBe(app.at(b.id).joinId);
    expect(app.messages).toEqual([]);
  });

  it('says "Pick two bubbles to join" instead of joining across the page', () => {
    const a = bubble({ x: 40, y: 40 });
    // The far corner of a 1240 x 1754 page: about 2000 units away, five
    // bubble widths, not a neighbour a child would mean by "join".
    const far = bubble({ x: 800, y: 1450 });
    const app = make([a, far]);

    app.editor.select([a.id]);
    app.tap('.bubbles-join');

    expect(app.at(a.id).joinId).toBeUndefined();
    expect(app.at(far.id).joinId).toBeUndefined();
    expect(app.messages).toEqual(['Pick two bubbles to join.']);
    expect(app.editor.stack.canUndo).toBe(false);
  });

  it('joins a neighbour inside 1.5 x the bubble', () => {
    // 1.5 x 200 = 300 from centre to centre: 280 is inside.
    const a = bubble({ x: 40, y: 40, w: 200, h: 200 });
    const near = bubble({ x: 40 + 280, y: 40, w: 200, h: 200 });
    const app = make([a, near]);
    app.editor.select([a.id]);
    app.tap('.bubbles-join');
    expect(app.at(a.id).joinId).toBeTruthy();
    expect(app.at(a.id).joinId).toBe(app.at(near.id).joinId);
    expect(app.messages).toEqual([]);
  });

  it('refuses a neighbour just past 1.5 x the bubble', () => {
    // 340 from centre to centre is outside the same 300 reach.
    const a = bubble({ x: 40, y: 40, w: 200, h: 200 });
    const far = bubble({ x: 40 + 340, y: 40, w: 200, h: 200 });
    const app = make([a, far]);
    app.editor.select([a.id]);
    app.tap('.bubbles-join');
    expect(app.at(a.id).joinId).toBeUndefined();
    expect(app.messages).toEqual(['Pick two bubbles to join.']);
  });
});
