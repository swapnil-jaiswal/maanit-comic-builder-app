// @vitest-environment jsdom
/**
 * The Story text panel and the dock (round 2 follow-up, redone).
 *
 * The panel is 360 px of fields on the right of the window (z 45), exactly
 * where a Tall page's dock sits (z 40). Hiding the dock while the panel was open
 * left the child without Delete, Lock and the style controls, so the dock now
 * measures the panel as an obstacle and takes the free side of the page: both
 * stay on screen and neither covers the other. Closing the panel (✖, Escape, or
 * the comic changing under it) puts the dock back on its own side.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { createComic } from '../../src/format/comic.js';
import { registry } from '../../src/core/registry.js';
import { setup as setupCaptions } from '../../src/packages/captions/index.js';
import { setupDock } from '../../src/ui/dock.js';

/** The stage, the page on it and the Story text panel, at 1366x768. */
const STAGE = { left: 170, top: 52, right: 1366, bottom: 652 };
const PAGE = { left: 568, top: 60, right: 977, bottom: 646 };
const PANEL = { left: 994, top: 72, right: 1354, bottom: 632 };

/** A box in the shape getBoundingClientRect() returns the useful part of. */
function box(left, top, right, bottom) {
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** A one-page comic whose first page is a normal four-panel page. */
function harness() {
  const comic = createComic('Test', 'tall');
  comic.pages[0].layout = '4';
  const editor = new Editor({ comic });

  // jsdom has no layout, so the dock is given the boxes it measures.
  const stage = document.createElement('div');
  stage.id = 'stage';
  stage.getBoundingClientRect = () => box(STAGE.left, STAGE.top, STAGE.right, STAGE.bottom);
  const canvasEl = document.createElement('canvas');
  canvasEl.getBoundingClientRect = () => box(PAGE.left, PAGE.top, PAGE.right, PAGE.bottom);
  stage.append(canvasEl);
  document.body.append(stage);
  editor.view = {
    canvas: { upperCanvasEl: canvasEl },
    pageToScreen: ({ x, y }) => ({
      x: PAGE.left + (x / comic.page.width) * PAGE.width,
      y: PAGE.top + (y / comic.page.height) * PAGE.height,
    }),
  };
  return editor;
}

const storyTool = () => registry.get('story');

describe('the Story text panel and the dock side by side', () => {
  /** @type {(() => void)[]} */
  const stops = [];

  afterEach(() => {
    while (stops.length) stops.pop()();
    document.body.innerHTML = '';
  });

  /** A dock with one section up, on the page the harness drew. */
  function docked(editor) {
    const dock = setupDock(editor);
    stops.push(dock.destroy);
    stops.push(setupCaptions(editor));
    const panel = document.createElement('div');
    panel.hidden = false;
    document.body.append(panel);
    dock.add({ id: 'objects', title: '🧰 This thing', order: 10, element: panel });
    // Nothing is selected: this file is about the panel, and about the dock
    // placing itself beside the page rather than hiding behind the panel.
    dock.refresh();
    return dock;
  }

  it('keeps the dock on screen, on the free left side of the page, while the panel is open', () => {
    const editor = harness();
    const dock = docked(editor);
    expect(dock.element.hidden).toBe(false);
    const at = (prop) => Number.parseFloat(dock.element.style[prop]);
    const before = at('left');
    // Beside a Tall page with nothing in the way, the dock takes the right.
    expect(before).toBeGreaterThanOrEqual(PAGE.right);

    storyTool().activate(editor);
    const panel = document.querySelector('.captions-panel');
    expect(panel.hidden).toBe(false);

    // The panel is measured where it is drawn: the dock takes the other side.
    panel.getBoundingClientRect = () => box(PANEL.left, PANEL.top, PANEL.right, PANEL.bottom);
    dock.refresh();

    expect(dock.element.hidden, 'the dock stays up while the child writes').toBe(false);
    expect(dock.element.classList.contains('dock-side')).toBe(true);
    expect(at('left')).toBeLessThan(before);
    expect(at('left')).toBeGreaterThanOrEqual(STAGE.left + 8);
    expect(at('left') + at('width')).toBeLessThanOrEqual(PAGE.left);
    expect(at('left') + at('width')).toBeLessThanOrEqual(PANEL.left);
  });

  it('comes back to its own side when the panel closes', () => {
    const editor = harness();
    const dock = docked(editor);
    const at = (prop) => Number.parseFloat(dock.element.style[prop]);
    const before = at('left');

    storyTool().activate(editor);
    const panel = document.querySelector('.captions-panel');
    panel.getBoundingClientRect = () => box(PANEL.left, PANEL.top, PANEL.right, PANEL.bottom);
    dock.refresh();
    expect(at('left')).not.toBe(before);

    panel.getBoundingClientRect = () => box(0, 0, 0, 0);
    panel.querySelector('.captions-close').click();
    dock.refresh();
    expect(panel.hidden).toBe(true);
    expect(dock.element.hidden).toBe(false);
    expect(at('left')).toBe(before);
  });

  it('comes back when a new comic loads under the open panel', () => {
    const editor = harness();
    const dock = docked(editor);
    const at = (prop) => Number.parseFloat(dock.element.style[prop]);
    const before = at('left');

    storyTool().activate(editor);
    const panel = document.querySelector('.captions-panel');
    panel.getBoundingClientRect = () => box(PANEL.left, PANEL.top, PANEL.right, PANEL.bottom);
    dock.refresh();
    expect(at('left')).not.toBe(before);

    panel.getBoundingClientRect = () => box(0, 0, 0, 0);
    editor.emit('comic', editor.comic);
    dock.refresh();
    expect(panel.hidden).toBe(true);
    expect(dock.element.hidden).toBe(false);
    expect(at('left')).toBe(before);
  });

  it('closes on Escape from a field in the panel', () => {
    const editor = harness();
    stops.push(setupCaptions(editor));
    storyTool().activate(editor);
    const panel = document.querySelector('.captions-panel');
    const field = panel.querySelector('.captions-input');
    expect(panel.hidden).toBe(false);

    field.focus();
    const press = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field.dispatchEvent(press);

    expect(panel.hidden).toBe(true);
    expect(press.defaultPrevented).toBe(true);
  });

  it('does not touch a dock-less setup', () => {
    const editor = harness();
    stops.push(setupCaptions(editor));
    expect(() => storyTool().activate(editor)).not.toThrow();
    expect(document.querySelector('.captions-panel').hidden).toBe(false);
  });
});
