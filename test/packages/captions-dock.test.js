// @vitest-environment jsdom
/**
 * The Story text panel and the dock (round 2 follow-up).
 *
 * The panel is a 360 px dialog on the right of the window (z 45), exactly where
 * a Tall page's dock sits (z 40), so opening it used to draw it over the dock's
 * controls. The dock now steps aside while the panel is open: the panel is the
 * thing the child is typing into, and nothing floats under it. Closing the
 * panel (✖, or the comic changing under it) brings the dock back.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { registry } from '../../src/core/registry.js';
import { setup as setupCaptions } from '../../src/packages/captions/index.js';
import { setupDock } from '../../src/ui/dock.js';

/** A one-page comic whose first page is a normal four-panel page. */
function harness() {
  const comic = createComic('Test', 'tall');
  comic.pages[0].layout = '4';
  return new Editor({ comic });
}

const storyTool = () => registry.get('story');

describe('the Story text panel steps over the dock', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
  });

  it('hides the dock while the panel is open and brings it back on close', () => {
    const editor = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCaptions(editor));

    expect(dock.element.style.display).toBe('');

    storyTool().activate(editor);
    const panel = document.querySelector('.captions-panel');
    expect(panel.hidden).toBe(false);
    expect(dock.element.style.display).toBe('none');

    // Closing the panel puts the dock back where the layout wants it.
    panel.querySelector('.captions-close').click();
    expect(panel.hidden).toBe(true);
    expect(dock.element.style.display).toBe('');
  });

  it('also brings the dock back when a new comic loads under the open panel', () => {
    const editor = harness();
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCaptions(editor));

    storyTool().activate(editor);
    expect(dock.element.style.display).toBe('none');

    editor.emit('comic', editor.comic);
    expect(document.querySelector('.captions-panel').hidden).toBe(true);
    expect(dock.element.style.display).toBe('');
  });

  it('does not touch a dock-less setup', () => {
    const editor = harness();
    stops.push(setupCaptions(editor));
    expect(() => storyTool().activate(editor)).not.toThrow();
    expect(document.querySelector('.captions-panel').hidden).toBe(false);
  });
});
