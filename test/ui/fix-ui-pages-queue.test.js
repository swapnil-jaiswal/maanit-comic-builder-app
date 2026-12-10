// @vitest-environment jsdom
/**
 * The phone bar's queue when the page strip never starts (fix round, piece
 * "fui", Sol's finding).
 *
 * 📄 Pages is the one press that needs the page strip's own word (stripReady)
 * before it can be answered: its tray is built with the strip. src/main.js
 * makes the canvas, then the strip, then says the word, all in one turn - so a
 * strip that never says is a start that threw. Before this fix a Pages press
 * kept in that moment sat at the head of the queue for ever and ✏️ Draw and
 * ◂ / ▸ behind it never ran at all.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupMobileShell } from '../../src/ui/mobileShell.js';

/** A pretend editor with three pages, as far as the bar's presses go. */
function fakeEditor(pageCount = 3) {
  const pages = [];
  for (let i = 1; i <= pageCount; i += 1) pages.push({ id: `p${i}` });
  return {
    comic: { id: 'c1', pages },
    currentPageId: 'p1',
    stack: { canUndo: false },
    setCurrentPage(id) {
      this.currentPageId = id;
      this.emit('page', id);
    },
    listeners: new Map(),
    on(name, fn) {
      if (!this.listeners.has(name)) this.listeners.set(name, new Set());
      this.listeners.get(name).add(fn);
      return () => this.listeners.get(name).delete(fn);
    },
    emit(name, value) {
      for (const fn of this.listeners.get(name) || []) fn(value);
    },
  };
}

/** The page strip, as src/canvas/pageStrip.js leaves it on the editor. */
function fakeStrip(editor) {
  return {
    pageLabel: () => `${editor.currentPageId}/${editor.comic.pages.length}`,
    nextPage: () => {
      const at = editor.comic.pages.findIndex((p) => p.id === editor.currentPageId);
      if (at < 0 || at + 1 >= editor.comic.pages.length) return false;
      editor.setCurrentPage(editor.comic.pages[at + 1].id);
      return true;
    },
    prevPage: () => {
      const at = editor.comic.pages.findIndex((p) => p.id === editor.currentPageId);
      if (at <= 0) return false;
      editor.setCurrentPage(editor.comic.pages[at - 1].id);
      return true;
    },
  };
}

function buildPage() {
  document.body.innerHTML = `
    <header class="topbar">
      <h1 class="brand">Comic Studio</h1>
      <div class="topbar-actions">
        <span class="saved" id="saved"></span>
        <button id="my-comics">&#128218; My comics</button>
        <button id="open-file">&#128194; Open file</button>
        <button id="save-file">&#128190; Save an editable copy</button>
        <button id="edit-words" hidden>&#9999;&#65039; Edit words</button>
        <span class="zoom"><button id="zoom-in">+</button></span>
        <button id="undo">Undo</button>
        <button id="redo">Redo</button>
        <button id="update" hidden>Update available</button>
      </div>
    </header>
    <div class="tools-wrap" id="tools-wrap">
      <nav class="tools" id="tools">
        <button type="button" data-tool="bubble" aria-pressed="false">Bubble</button>
        <button type="button" data-tool="draw" aria-pressed="false">Draw</button>
      </nav>
    </div>
    <main class="stage" id="stage"></main>
    <footer class="pages" id="pages"></footer>`;
}

/**
 * The page is drawn, but the strip never gives its word: the start threw
 * between making the canvas and calling shell.stripReady().
 * @param {object} editor
 */
function drawPageWithoutStripWord(editor) {
  const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
  const frame = document.createElement('div');
  frame.className = 'canvas-container';
  frame.append(document.createElement('canvas'));
  stage.append(frame);
  // The strip put itself on the editor before it threw.
  editor.pageStrip = fakeStrip(editor);
}

/** Let the stage watch and the shell's one-turn re-check run. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 40));
}

let shell = null;
let editor = null;

beforeEach(() => {
  buildPage();
  editor = fakeEditor();
  shell = setupMobileShell(editor, {
    viewport: () => ({ width: 390, height: 844 }),
    coarse: () => true,
  });
});

afterEach(() => {
  if (shell) shell.destroy();
  shell = null;
  document.body.innerHTML = '';
});

/** What the tile and the tray heard: the bar presses the laptop's own tile. */
function heard() {
  const log = [];
  const tile = document.querySelector('#tools button[data-tool="draw"]');
  tile.addEventListener('click', () => log.push('draw'));
  const stage = document.getElementById('stage');
  stage.addEventListener('comic:open-pages', () => log.push('pages'));
  return log;
}

describe('a Pages press kept while the page is on its way', () => {
  it('is dropped when the strip never says, instead of blocking Draw behind it', async () => {
    const log = heard();
    document.getElementById('mob-pages').click();
    document.getElementById('mob-draw').click();
    // The page arrives; the strip is there but never gives its word.
    drawPageWithoutStripWord(editor);
    await settle();
    // Draw ran. The Pages press had no tray to open and was dropped, not kept.
    expect(log).toEqual(['draw']);
  });

  it('drains the presses behind it in the order the child made them', async () => {
    const log = [];
    const tile = document.querySelector('#tools button[data-tool="draw"]');
    tile.addEventListener('click', () => log.push('draw'));
    editor.on('page', (id) => log.push(`page ${id}`));
    document.getElementById('mob-pages').click();
    // The page arrives with the strip on it, and the bar catches up on the
    // page count (so ◂ / ▸ are live) before the strip ever gives its word.
    drawPageWithoutStripWord(editor);
    shell.sync();
    // A step, then Draw: both made after the Pages press, so both wait behind
    // it until the impossible Pages press is dropped.
    document.getElementById('mob-next').click();
    document.getElementById('mob-draw').click();
    await settle();
    // Next stepped the page, then Draw ran, in the order the child made them;
    // the Pages press is gone rather than answered late.
    expect(log).toEqual(['page p2', 'draw']);
  });

  it('does not keep a Pages press made after the strip turned out to have failed', async () => {
    const log = heard();
    document.getElementById('mob-pages').click();
    drawPageWithoutStripWord(editor);
    await settle();
    // A second Pages press, now that the tray is known never to come.
    document.getElementById('mob-pages').click();
    document.getElementById('mob-draw').click();
    await settle();
    expect(log).toEqual(['draw']);
  });

  it('still answers a Pages press kept for a strip that does say it is built', async () => {
    const log = heard();
    document.getElementById('mob-pages').click();
    // The strip is built in the same turn as the canvas, and says so.
    drawPageWithoutStripWord(editor);
    shell.stripReady();
    await settle();
    expect(log).toEqual(['pages']);
  });
});
