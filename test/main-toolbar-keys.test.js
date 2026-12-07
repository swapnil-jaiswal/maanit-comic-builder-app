// @vitest-environment jsdom
/**
 * keysBelongElsewhere() in src/main.js gave a focused button inside
 * role="toolbar" (the object bar, the drawing bar, the bubble style bar) every
 * key. So after tabbing to, or clicking, one of those buttons, Ctrl+Z, Ctrl+Y,
 * Delete and the tool letters all did nothing - the page looked frozen even
 * though the child had never left it (review 20).
 *
 * A toolbar walks its own buttons with the arrow keys; every other shortcut
 * still belongs to the page. A text field and an open dialog keep every key.
 *
 * src/main.js is the page entry and its keys live inside main(), so the test
 * imports it for real with everything around the editor stubbed: the editor,
 * the commands and the comic are the real ones.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { updateObject } from '../src/core/edits.js';
import { recount } from '../src/core/sizeBudget.js';

/** The editor main.js builds, caught as the canvas view is made. */
let editor = null;

vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => null } }));
vi.mock('../src/core/packages.js', () => ({ loadPackages: async () => ({ failed: [] }) }));
vi.mock('../src/canvas/view.js', () => ({
  ZOOM_LEVELS: [1, 1.5],
  CanvasView: class {
    constructor(made) {
      editor = made;
      this.zoomLevel = 1;
      this.canvas = { on() {} };
    }
    zoomStep() {}
  },
}));
vi.mock('../src/canvas/pageStrip.js', () => ({ PageStrip: class {} }));
vi.mock('../src/ui/editWords.js', () => ({ setupEditWords: () => ({ open() {} }) }));
vi.mock('../src/save/projects.js', () => ({ ComicStore: class {} }));
vi.mock('../src/save/ui.js', () => ({ setupSaving: async () => {} }));
vi.mock('../src/save/aiKey.js', () => ({ keepOnlyPinHash() {} }));

/** Any element main() asks the page for: a real, detached element. */
function fakeElement() {
  return document.createElement('div');
}

/** Press a key at `target`. */
function press(key, { target = document.body, ...extra } = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(event);
  return event;
}

/** Put the first object of the current page at `x` and select it. */
function selectedAt(x) {
  const object = editor.currentPage.objects[0];
  object.x = x;
  object.y = 100;
  editor.select([object.id]);
  return object;
}

beforeAll(async () => {
  document.getElementById = () => fakeElement();
  await import('../src/main.js');
  for (let i = 0; i < 200 && !editor; i += 1) await new Promise((resolve) => { setTimeout(resolve, 1); });
  if (!editor) throw new Error('src/main.js did not build an editor');
});

beforeEach(() => {
  document.body.innerHTML = '';
  editor.stack.clear();
  editor.select([]);
  recount(editor.comic);
});

describe('the keys a toolbar owns', () => {
  /** A toolbar with one focused button, as the object bar leaves it after a click. */
  function focusedToolbarButton() {
    const bar = document.createElement('div');
    bar.setAttribute('role', 'toolbar');
    const button = document.createElement('button');
    button.textContent = '🔒 Lock';
    bar.append(button);
    document.body.append(bar);
    button.focus();
    expect(document.activeElement).toBe(button);
    return button;
  }

  /** One selected object, moved once so there is something to undo. */
  function movedOnce() {
    const object = selectedAt(50);
    editor.stack.execute(updateObject(editor.comic, editor.currentPage.id, object.id, { x: 60 }, 'move'));
    return object;
  }

  it('keeps Ctrl+Z and Ctrl+Y working from a toolbar button', () => {
    const object = movedOnce();
    const button = focusedToolbarButton();

    press('z', { target: button, ctrlKey: true });
    expect(object.x).toBe(50);

    press('y', { target: button, ctrlKey: true });
    expect(object.x).toBe(60);
  });

  it('keeps other shortcuts working from a toolbar button', () => {
    const object = movedOnce();
    const button = focusedToolbarButton();
    editor.select([object.id]);

    const event = press('Delete', { target: button });
    expect(event.defaultPrevented).toBe(true);
    expect(editor.currentPage.objects.some((o) => o.id === object.id)).toBe(false);
  });

  it('still leaves the arrow keys to the toolbar, so nothing nudges and the stage may scroll', () => {
    const object = movedOnce();
    const button = focusedToolbarButton();

    const event = press('ArrowRight', { target: button });
    expect(object.x).toBe(60);
    // Not ours: the stage keeps its own scrolling.
    expect(event.defaultPrevented).toBe(false);
    expect(editor.stack.undoLabel).toBe('move');
  });

  it('still leaves a text field and a dialog every key', () => {
    const object = movedOnce();
    const field = document.createElement('input');
    document.body.append(field);
    field.focus();
    press('z', { target: field, ctrlKey: true });
    expect(object.x).toBe(60);

    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    const button = document.createElement('button');
    dialog.append(button);
    document.body.append(dialog);
    button.focus();
    press('z', { target: button, ctrlKey: true });
    expect(object.x).toBe(60);
  });
});
