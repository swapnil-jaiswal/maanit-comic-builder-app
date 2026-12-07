// @vitest-environment jsdom
/**
 * The 🎨 Style popover of the bubble toolbar (pr21 review, finding 2).
 *
 * Beside the page the toolbar is a section of the scrolling dock, so the Style
 * controls open below the fold: the child taps Style and nothing appears to
 * happen. Showing them now scrolls them into view, with `block: 'nearest'` so
 * only the dock scrolls and the page never jumps.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bubble, cleanup, make } from './bubbles-toolbar-harness.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the Style popover', () => {
  it('scrolls its controls into view when they open', () => {
    const a = bubble({ x: 40, y: 40 });
    const app = make([a]);
    app.editor.select([a.id]);

    /** @type {{ el: Element, args: object[] }[]} */
    const seen = [];
    // jsdom has no layout and no scrollIntoView: record what the toolbar asks.
    Element.prototype.scrollIntoView = function scrollIntoView(...args) {
      seen.push({ el: this, args });
    };

    app.tap('.bubbles-look');
    const look = document.querySelector('.bubbles-pop .bubbles-look-pop');
    expect(look.hidden).toBe(false);
    expect(seen).toHaveLength(1);
    expect(seen[0].el).toBe(look);
    expect(seen[0].args[0]).toMatchObject({ block: 'nearest' });

    // Closing it again scrolls nothing: the child can see where they are.
    app.tap('.bubbles-look');
    expect(look.hidden).toBe(true);
    expect(seen).toHaveLength(1);
  });
});
