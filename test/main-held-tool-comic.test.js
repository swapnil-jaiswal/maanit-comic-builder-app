// @vitest-environment jsdom
/**
 * A held Draw press, and a different comic (piece phone_boot3, item 2).
 *
 * The phone shell is set up before the save code runs, so on a phone the Add
 * grid - the laptop's own tool rail, moved into the sheet - is on screen for a
 * moment with no canvas under it. A tool that needs the canvas (Draw) has its
 * press held there and started once the view exists (piece phone_boot2, item
 * 1, and test/main-held-tool.test.js). But that same wait is where the save
 * code opens another comic - the recovery box is answered, or a file is
 * opened. The press was made for the comic that was on screen then, so it must
 * be dropped when a different one is loaded, not started on the new comic the
 * moment the view arrives.
 *
 * The harness is test/main-held-tool.test.js's: src/main.js is imported for
 * real with everything around the editor stubbed, and the save code's wait is
 * held open until this test lets it go. That wait is also where the editor is
 * caught, which the other test does not need and this one does: the `comic`
 * event has to happen while there is no view.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { sampleComic } from '../src/sample/sample.js';

/** The editor main.js builds, caught as the save code is handed it. */
let editor = null;
/** Lets main() past the save code's wait, which is when there is no canvas. */
const gate = vi.hoisted(() => ({ release: null }));
/** How many times each fake tool started. */
const starts = vi.hoisted(() => ({ draw: 0, bubble: 0 }));

// A real store, so setupSaving runs; it is `setupSaving` that waits.
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => ({ db: {} }) } }));
vi.mock('../src/core/packages.js', async () => {
  // The real registry: main.js draws the rail from it, and the tiles are the
  // very buttons a child presses in the Add grid.
  const { registry } = await import('../src/core/registry.js');
  return {
    loadPackages: async () => {
      registry.register({
        id: 'bubble', label: '💬 Bubble', icon: '💬', group: 'add', order: 10, oneShot: true,
        activate: () => { starts.bubble += 1; },
      });
      registry.register({
        id: 'draw', label: 'Draw', icon: '✏️', group: 'draw', order: 10, shortcut: 'd', needsCanvas: true,
        activate: () => { starts.draw += 1; },
      });
      return { failed: [] };
    },
  };
});
vi.mock('../src/save/projects.js', () => ({ ComicStore: class {} }));
vi.mock('../src/save/ui.js', () => ({
  // The editor is caught here: main.js is parked at this promise while the
  // test presses Add -> Draw, which is the moment before the view is made.
  setupSaving: (made) => {
    editor = made;
    return new Promise((resolve) => { gate.release = resolve; });
  },
  saveLabelNow: () => 'Save a copy',
}));
vi.mock('../src/save/aiKey.js', () => ({ keepOnlyPinHash() {} }));
vi.mock('../src/canvas/pageStrip.js', () => ({ PageStrip: class {} }));
vi.mock('../src/ui/editWords.js', () => ({ setupEditWords: () => ({ open() {} }) }));
vi.mock('../src/canvas/view.js', () => ({
  ZOOM_LEVELS: [1],
  CanvasView: class {
    constructor(made, stage) {
      editor = made;
      this.zoomLevel = 1;
      this.canvas = { on() {} };
      // As the real view does, and in the same order: it hands itself to the
      // editor, then puts its canvas in the stage.
      made.view = this;
      stage.textContent = '';
      stage.append(document.createElement('canvas'));
    }

    zoomStep() {}
  },
}));

/** The page as src/index.html has it, on a phone's own window. */
function buildPage() {
  Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });
  document.body.innerHTML = `
    <header class="topbar">
      <h1 class="brand">Comic Studio</h1>
      <div class="topbar-actions">
        <span class="saved" id="saved"></span>
        <button id="my-comics">📚 My comics</button>
        <button id="open-file">📂 Open file</button>
        <button id="save-file">💾 Save a copy</button>
        <button id="edit-words" hidden>✏️ Edit words</button>
        <span class="zoom">
          <button id="zoom-out">-</button><span id="zoom-level">100%</span>
          <button id="zoom-in">+</button><button id="zoom-fit">Fit</button>
        </span>
        <button id="undo">Undo</button>
        <button id="redo">Redo</button>
        <button id="update" hidden>Update available</button>
      </div>
    </header>
    <div class="tools-wrap" id="tools-wrap">
      <nav class="tools" id="tools"></nav>
      <button id="tools-more" hidden>more</button>
    </div>
    <main class="stage" id="stage"></main>
    <footer class="pages" id="pages"></footer>
    <div id="status" hidden><span data-status-text></span><button data-status-close hidden>✖</button></div>
    <dialog id="words-dialog"></dialog>`;
}

/** Wait for `check` to say yes, in the microtask and timer queue main() uses. */
async function until(check) {
  for (let i = 0; i < 1000; i += 1) {
    if (check()) return;
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  throw new Error('the page never got there');
}

beforeAll(async () => {
  buildPage();
  await import('../src/main.js');
  await until(() => Boolean(gate.release));
});

describe('a held tool, and a different comic', () => {
  /** The tile a child presses, inside the phone's Add grid. */
  const tile = (id) => document.querySelector(`#add-sheet #tools button[data-tool="${id}"]`);

  it('drops the held press when another comic is loaded before the view (item 2)', async () => {
    // The bars are up, the grid is the laptop's own rail, and there is no
    // canvas: Draw is held here, not started.
    expect(editor, 'the save code has the editor, and there is no view').toBeTruthy();
    expect(editor.view).toBeFalsy();
    expect(document.getElementById('stage').querySelector('canvas')).toBe(null);
    tile('draw').click();
    expect(starts.draw).toBe(0);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('false');

    // A different comic opens while the view is still not made: the recovery
    // box was answered, or a file was opened.
    editor.emit('comic', sampleComic());

    // The save code lets go and the view is made. The press belonged to the
    // comic it was made on, so it is not started on this one's page.
    gate.release();
    await until(() => Boolean(editor.view));
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(starts.draw, 'the press was made for the comic that was on screen').toBe(0);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('false');
  });
});
