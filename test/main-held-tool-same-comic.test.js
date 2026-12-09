// @vitest-environment jsdom
/**
 * A held Draw press, and the same comic again (piece phone_boot4, item 1).
 *
 * test/main-held-tool-comic.test.js has the other half of this rule: a
 * DIFFERENT comic loaded before the view drops the press. But "a comic was
 * loaded" is not the same news as "another comic is on screen": the recovery
 * box can answer with the very comic that is already up (a reload, a retry),
 * and the press the child made on it is still theirs. It is kept, and started
 * once the view is made - once, not twice.
 *
 * The harness is that file's, with the gate held open for the same moment:
 * src/main.js is imported for real with everything around the editor stubbed,
 * and the save code's wait is held until the test lets it go.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

/** The editor main.js builds, caught as the save code is handed it. */
let editor = null;
/** Lets main() past the save code's wait, which is when there is no canvas. */
const gate = vi.hoisted(() => ({ release: null }));
/** How many times the fake Draw tool started. */
const starts = vi.hoisted(() => ({ draw: 0 }));

// A real store, so setupSaving runs; it is `setupSaving` that waits.
vi.mock('../src/core/assets.js', () => ({ AssetStore: { open: async () => ({ db: {} }) } }));
vi.mock('../src/core/packages.js', async () => {
  const { registry } = await import('../src/core/registry.js');
  return {
    loadPackages: async () => {
      registry.register({
        id: 'bubble', label: '💬 Bubble', icon: '💬', group: 'add', order: 10, oneShot: true,
        activate: () => {},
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
  // test presses the Add grid's Draw, which is the moment before the view.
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

describe('a held tool, and the same comic again', () => {
  /** The tile a child presses, inside the phone's Add grid. */
  const tile = (id) => document.querySelector(`#add-sheet #tools button[data-tool="${id}"]`);

  it('keeps the held press when the same comic is loaded before the view (item 1)', async () => {
    expect(editor, 'the save code has the editor, and there is no view').toBeTruthy();
    expect(editor.view).toBeFalsy();
    tile('draw').click();
    expect(starts.draw, 'held, not started: there is no canvas yet').toBe(0);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('false');

    // The box was answered, and the answer is the comic already on screen, or
    // a file of it was opened again: the same comic, by its id.
    editor.emit('comic', editor.comic);

    // The save code lets go and the view is made: the press was made on this
    // comic, so it starts - once.
    gate.release();
    await until(() => Boolean(editor.view));
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(starts.draw, 'the press belonged to this comic').toBe(1);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('true');
  });
});
