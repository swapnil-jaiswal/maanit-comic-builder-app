// @vitest-environment jsdom
/**
 * A nudge of several objects is one command made of parts (src/main.js). When a
 * later part is refused - a comic one byte under its byte cap, where the first
 * object still fits and the next does not - the parts already applied stayed
 * applied, and the stack, which never recorded the command, could not take the
 * move back: the child was left with half a nudge and no Undo (review 20).
 *
 * The command must roll its own parts back, exactly as one object's command
 * already leaves nothing behind when its budget check refuses it.
 *
 * src/main.js is the page entry and its keys live inside main(), so the test
 * imports it for real with everything around the editor stubbed: the editor,
 * the commands and the comic are the real ones.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { FLIP_LIMITS } from '../src/format/flipbook.js';
import { comicBytes, recount } from '../src/core/sizeBudget.js';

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

/** Press a key at the page body. */
function press(key, extra = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  document.body.dispatchEvent(event);
  return event;
}

const CAP = FLIP_LIMITS.maxComicBytes;

/**
 * Put the comic exactly `bytes` under its cap, so the next small growth is what
 * the byte budget has to refuse. `pad` is a real field of the comic, so the
 * running total is honest.
 */
function fillTo(comic, bytes) {
  comic.pad = '';
  const bare = recount(comic);
  comic.pad = 'x'.repeat(bytes - bare);
  expect(recount(comic)).toBe(bytes);
}

/** Put the first `xs.length` objects of the current page at those x values and select them. */
function moversAt(xs) {
  const page = editor.currentPage;
  const objects = page.objects.slice(0, xs.length);
  objects.forEach((object, i) => {
    object.x = xs[i];
    object.y = 100;
  });
  editor.select(objects.map((object) => object.id));
  return objects;
}

beforeAll(async () => {
  document.getElementById = () => fakeElement();
  // A refused press throws out of the keydown listener; jsdom would report it.
  window.addEventListener('error', (e) => e.preventDefault());
  await import('../src/main.js');
  for (let i = 0; i < 200 && !editor; i += 1) await new Promise((resolve) => { setTimeout(resolve, 1); });
  if (!editor) throw new Error('src/main.js did not build an editor');
});

beforeEach(() => {
  document.body.innerHTML = '';
  editor.stack.clear();
  editor.select([]);
  delete editor.comic.pad;
  recount(editor.comic);
});

describe('a nudge of several objects', () => {
  it('rolls its early moves back when a later object is refused, leaving no undo step', () => {
    const comic = editor.comic;
    const [first, second] = moversAt([9, 99]);
    // One byte under the cap: 9 -> 10 fits, 99 -> 100 would pass it.
    fillTo(comic, CAP - 1);

    press('ArrowRight');

    expect({ first: first.x, second: second.x }).toEqual({ first: 9, second: 99 });
    expect(editor.stack.canUndo).toBe(false);
    expect(comicBytes(comic)).toBe(CAP - 1);
  });

  it('rolls a refused redo back too, and keeps the step for another try', () => {
    const comic = editor.comic;
    const [first, second] = moversAt([9, 99]);
    fillTo(comic, CAP - 5);

    press('ArrowRight');
    expect([first.x, second.x]).toEqual([10, 100]);
    editor.stack.sealLast();
    editor.stack.undo();
    expect([first.x, second.x]).toEqual([9, 99]);

    // Something else fills the comic while the nudge waits in the redo list.
    fillTo(comic, CAP - 1);

    expect(() => editor.stack.redo()).toThrow();

    expect([first.x, second.x]).toEqual([9, 99]);
    expect(comicBytes(comic)).toBe(CAP - 1);
    expect(editor.stack.canRedo).toBe(true);
  });

  it('still moves the whole group in one undo step when nothing is refused', () => {
    const comic = editor.comic;
    const [first, second] = moversAt([9, 99]);

    press('ArrowRight');
    press('ArrowRight');

    expect([first.x, second.x]).toEqual([11, 101]);
    expect(comicBytes(comic)).toBeLessThan(CAP);
    // Both presses on the same objects are one gesture: one undo takes them back.
    expect(editor.stack.canUndo).toBe(true);
    press('z', { ctrlKey: true });
    expect([first.x, second.x]).toEqual([9, 99]);
    expect(editor.stack.canUndo).toBe(false);
  });
});
