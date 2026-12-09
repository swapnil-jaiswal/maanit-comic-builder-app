// @vitest-environment jsdom
/**
 * A tool that needs the page's canvas, picked from the phone's Add grid in the
 * moment before the canvas exists (piece phone_boot2, item 1).
 *
 * src/main.js sets the phone shell up before the save code runs, so the Add
 * grid - the laptop's own tool rail, moved into the sheet - is on a phone's
 * screen for a moment when there is no canvas under it yet. Picking Draw then
 * marked its tile pressed and refused to start ("Drawing needs the page to be
 * open"), and a second press did nothing at all, because setActive() saw its
 * own tool already active. The press must be kept instead, and started the
 * moment the view exists - and the tile must not claim a mode that never
 * started.
 *
 * src/main.js is the page entry and its tools live inside main(), so the test
 * imports it for real with everything around the editor stubbed, the way
 * test/main-toolbar-keys.test.js does. The save code's wait is where the page
 * is caught mid-start: it is held open until this test lets it go.
 */
import { describe, it, expect, beforeAll, vi } from 'vitest';

/** The editor main.js builds, caught as the canvas view is made. */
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
  setupSaving: () => new Promise((resolve) => { gate.release = resolve; }),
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

describe('a tool picked before the canvas exists', () => {
  /** The tile a child presses, inside the phone's Add grid. */
  const tile = (id) => document.querySelector(`#add-sheet #tools button[data-tool="${id}"]`);

  it('holds Draw until the view is made, and starts it then (item 1)', async () => {
    // The bars are up and the grid is the laptop's own rail, as main.js leaves
    // it while the save code waits - and there is no canvas under any of it.
    expect(document.getElementById('mobile-bar').hidden).toBe(false);
    expect(tile('draw')).toBeTruthy();
    expect(document.getElementById('stage').querySelector('canvas')).toBe(null);

    // A tool that needs no canvas starts at once: only Draw waits.
    tile('bubble').click();
    expect(starts.bubble).toBe(1);

    // Draw, in the moment before the canvas: not started, and not shown
    // pressed. The lit tile that did nothing was the bug.
    tile('draw').click();
    expect(starts.draw).toBe(0);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('false');
    // A second press is the same request, not a lost one.
    tile('draw').click();
    expect(starts.draw).toBe(0);

    // The save code lets go: the view is made, and the kept press is answered
    // once, with the tile now really on.
    gate.release();
    await until(() => starts.draw > 0);
    expect(editor.view, 'the view the press waited for').toBeTruthy();
    expect(starts.draw).toBe(1);
    expect(tile('draw').getAttribute('aria-pressed')).toBe('true');
  });
});
