// @vitest-environment jsdom
/**
 * The B and I letter buttons (pr19 review, finding 3).
 *
 * One tap of Bold or Italic is one undo step, however many bubbles are
 * selected, and it is sealed on both sides: two quick taps of the same button
 * stay two steps, so Undo brings back the first tap's state instead of jumping
 * over both. Before this, the two taps merged into one command (updateObject's
 * merge, same keys, inside the merge window) and a selection wrote one command
 * per bubble.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { bubble, cleanup, make } from './bubbles-toolbar-harness.js';

afterEach(cleanup);

describe('B and I letter buttons', () => {
  it('keeps two quick Bold taps apart, so one Undo restores the first tap', () => {
    const a = bubble({ x: 40, y: 40 });
    const app = make([a]);
    app.editor.select([a.id]);

    app.tap('.bubbles-bold');
    expect(app.at(a.id).bold).toBe(true);
    app.tap('.bubbles-bold');
    // Back to the default is "no bold field at all", which is how the look is
    // saved (docs/FORMAT.md: a field at its default is never written).
    expect(app.at(a.id).bold).toBeUndefined();

    // Two taps, two steps: the first Undo is the second tap's change only.
    app.editor.stack.undo();
    expect(app.at(a.id).bold).toBe(true);
    app.editor.stack.undo();
    expect(app.at(a.id).bold).toBeUndefined();
    expect(app.editor.stack.canUndo).toBe(false);
  });

  it('keeps two quick Italic taps apart too', () => {
    const a = bubble({ x: 40, y: 40 });
    const app = make([a]);
    app.editor.select([a.id]);

    app.tap('.bubbles-italic');
    app.tap('.bubbles-italic');
    app.editor.stack.undo();
    expect(app.at(a.id).italic).toBe(true);
    app.editor.stack.undo();
    expect(app.at(a.id).italic).toBeUndefined();
  });

  it('styles every selected bubble in one undo step', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const c = bubble({ x: 40, y: 340 });
    const app = make([a, b, c]);
    app.editor.select([a.id, b.id]);

    const steps = app.editor.stack.done.length;
    app.tap('.bubbles-bold');
    expect(app.at(a.id).bold).toBe(true);
    expect(app.at(b.id).bold).toBe(true);
    // One tap, one step — and the third, unselected bubble was left be.
    expect(app.editor.stack.done.length).toBe(steps + 1);
    expect(app.editor.stack.undoLabel).toBe('bold');
    expect(app.at(c.id).bold).toBeUndefined();

    app.editor.stack.undo();
    expect(app.at(a.id).bold).toBeUndefined();
    expect(app.at(b.id).bold).toBeUndefined();
  });

  it('undoes Bold for a selection in one step, all of them at once', () => {
    const a = bubble({ x: 40, y: 40 });
    const b = bubble({ x: 480, y: 40 });
    const app = make([a, b]);
    app.editor.select([a.id, b.id]);

    app.tap('.bubbles-bold');
    app.editor.stack.undo();
    expect(app.editor.stack.canUndo).toBe(false);
    expect(app.at(a.id).bold).toBeUndefined();
    expect(app.at(b.id).bold).toBeUndefined();
  });
});
