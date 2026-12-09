// @vitest-environment jsdom
/**
 * The phone shell (src/ui/mobileShell.js): the phone test, the two bars, the
 * More menu and the Add grid, all built from the elements the laptop already
 * uses - no second copy of a tool tile and no second handler.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  phoneKind, pageNav, stepPage, setupMobileShell,
} from '../../src/ui/mobileShell.js';
import { PageStrip, pageLabel, nextPage, prevPage } from '../../src/canvas/pageStrip.js';

/** A pretend editor with three pages, or as many as a test needs. */
function fakeEditor(pageCount = 3) {
  const pages = [];
  for (let i = 1; i <= pageCount; i += 1) pages.push({ id: `p${i}` });
  return {
    comic: { id: 'c1', pages },
    currentPageId: 'p2',
    // A real editor's undo stack, as far as a phone's strip asks it.
    stack: { canUndo: false, undo() {} },
    setCurrentPage(id) {
      if (!this.comic.pages.some((p) => p.id === id)) throw new Error(`no page ${id}`);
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

/** The shell the last start() made, so a helper can give it the strip's word. */
let activeShell = null;

/**
 * The page strip, as src/canvas/pageStrip.js leaves it on the editor: the shell
 * asks it for "n/m" and steps the page through it, rather than counting a
 * second way. A drawn page has both the canvas and this.
 * @param {object} editor
 */
function fakeStrip(editor) {
  return {
    pageLabel: () => pageLabel(editor),
    nextPage: () => nextPage(editor),
    prevPage: () => prevPage(editor),
  };
}

/**
 * The view's own canvases, as src/canvas/view.js puts them in the stage.
 * @param {object} [editor]
 * @param {{ ready?: boolean }} [options] `ready: false` is the strip as the
 *   editor holds it, with no word yet that it is built.
 */
function drawPage(editor, { ready = true } = {}) {
  const stage = /** @type {HTMLElement} */ (document.getElementById('stage'));
  const frame = document.createElement('div');
  frame.className = 'canvas-container';
  frame.append(document.createElement('canvas'), document.createElement('canvas'));
  stage.append(frame);
  // Made in the same breath as the canvas (src/main.js): a page a test calls
  // drawn has the strip too - built, and saying so through the shell's
  // stripReady(), which is the strip's own word that it is made (piece
  // phone_boot5) - unless it says it has not.
  if (editor) {
    editor.pageStrip = fakeStrip(editor);
    if (ready && activeShell) activeShell.stripReady();
  }
}

/**
 * The parts of the real page the shell works with.
 * @param {{ drawn?: boolean }} [options] `drawn: false` is the page as it is in
 *   the moment between the shell being set up and the view being made.
 */
function buildPage({ drawn = true } = {}) {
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
  if (drawn) drawPage();
  return document.getElementById('tools').children.length;
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('phoneKind', () => {
  it('calls a narrow or short window a phone, the way the CSS does', () => {
    expect(phoneKind(390, 844)).toBe('portrait');
    expect(phoneKind(412, 915)).toBe('portrait');
    expect(phoneKind(844, 390)).toBe('landscape');
    expect(phoneKind(700, 900)).toBe('portrait');
  });

  it('leaves a laptop, a tablet and a wide window alone', () => {
    expect(phoneKind(1366, 768)).toBe(null);
    expect(phoneKind(768, 1024)).toBe(null);
    expect(phoneKind(1024, 768)).toBe(null);
    expect(phoneKind(701, 501)).toBe(null);
    // One side inside the limit is enough: a short window is a phone.
    expect(phoneKind(701, 500)).toBe('landscape');
    expect(phoneKind(1024, 400)).toBe('landscape');
  });

  it('says nothing before the page has a size', () => {
    expect(phoneKind(0, 0)).toBe(null);
  });
});

describe('pageNav and stepPage', () => {
  it('reads "2/3" and the pages either side', () => {
    const editor = fakeEditor();
    expect(pageNav(editor.comic, 'p2')).toEqual({
      index: 1, count: 3, label: '2/3', prevId: 'p1', nextId: 'p3',
    });
  });

  it('stops at the first and last page rather than wrapping round', () => {
    expect(pageNav({ pages: [{ id: 'a' }, { id: 'b' }] }, 'a')).toMatchObject({ label: '1/2', prevId: null, nextId: 'b' });
    expect(pageNav({ pages: [{ id: 'a' }, { id: 'b' }] }, 'b')).toMatchObject({ label: '2/2', prevId: 'a', nextId: null });
  });

  it('steps the page, and does nothing at either end', () => {
    const editor = fakeEditor();
    expect(stepPage(editor, 1)).toBe(true);
    expect(editor.currentPageId).toBe('p3');
    expect(stepPage(editor, 1)).toBe(false);
    expect(editor.currentPageId).toBe('p3');
    expect(stepPage(editor, -1)).toBe(true);
    expect(editor.currentPageId).toBe('p2');
  });
});

describe('setupMobileShell', () => {
  /** @type {{ width: number, height: number }} */
  let size;
  /** @type {object} */
  let shell;

  beforeEach(() => {
    buildPage();
  });

  function start({ coarse = true, pages = 3 } = {}) {
    size = { width: 390, height: 844 };
    const editor = fakeEditor(pages);
    shell = setupMobileShell(editor, {
      viewport: () => ({ ...size }),
      coarse: () => coarse,
    });
    activeShell = shell;
    return editor;
  }

  afterEach(() => {
    if (shell) shell.destroy();
    shell = null;
    activeShell = null;
    vi.unstubAllGlobals();
  });

  /**
   * A MutationObserver stand-in the test fires by hand. The shell asks the
   * window for the constructor, so stubbing the global is enough, and the
   * stage watch can then be asked whether it took itself off.
   */
  function spyObserver() {
    /** @type {any[]} */
    const made = [];
    class Spy {
      constructor(callback) {
        this.callback = callback;
        this.target = null;
        this.disconnect = vi.fn();
        made.push(this);
      }

      observe(target) { this.target = target; }

      /** Deliver one record, as the browser does when the stage changes. */
      fire() { this.callback([]); }
    }
    vi.stubGlobal('MutationObserver', Spy);
    return made;
  }

  it('marks the page a phone in portrait, and touch', () => {
    start();
    expect(document.documentElement.dataset.phone).toBe('portrait');
    expect(document.documentElement.dataset.touch).toBe('1');
  });

  it('moves the laptop buttons it cannot fit into the More menu', () => {
    start();
    const more = document.getElementById('more-sheet');
    for (const id of ['my-comics', 'open-file', 'save-file', 'edit-words', 'update']) {
      expect(more.contains(document.getElementById(id))).toBe(true);
    }
    // The saved line and Undo/Redo stay in the top bar, where the plan puts them.
    expect(document.querySelector('.topbar-actions').contains(document.getElementById('undo'))).toBe(true);
    expect(document.querySelector('.topbar-actions').contains(document.getElementById('saved'))).toBe(true);
  });

  it('puts the real tool tiles in the Add grid, without a second copy', () => {
    start();
    const add = document.getElementById('add-sheet');
    expect(add.contains(document.getElementById('tools-wrap'))).toBe(true);
    expect(document.querySelectorAll('[data-tool]').length).toBe(2);
    expect(document.querySelectorAll('#tools button[data-tool]').length).toBe(2);
  });

  it('shows the bar, and no page count until the comic is real (item 2)', () => {
    const editor = start();
    const bar = document.getElementById('mobile-bar');
    expect(bar.hidden).toBe(false);
    // The comic on the screen is still the sample the page started with (no
    // `comic` event, no page strip): on a phone that has saved comics the
    // recovery box is up at this moment, asking which comic to open, and "1/3"
    // would be a count of a comic the child never chose.
    const count = document.querySelector('#mob-pages .mob-page-count');
    expect(count.textContent).toBe('');
    expect(document.getElementById('mob-pages').title).toBe('All the pages');
    // Once the editor says which comic it holds, the bar counts it.
    editor.emit('comic', editor.comic);
    expect(count.textContent).toBe('2/3');
    expect(document.getElementById('mob-pages').title).toBe('Pages 2/3');
  });

  it('keeps ◂ and ▸ off until the count is real (item 1)', () => {
    const editor = start();
    const prev = document.getElementById('mob-prev');
    const next = document.getElementById('mob-next');
    // The comic on screen is only the sample and the count is held back, so the
    // arrows are too: a live ◂ or ▸ here would step a comic the child never
    // chose, and the step would be lost the moment the box is answered.
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(true);
    // The editor says which comic it holds: the arrows come back from its pages.
    editor.emit('comic', editor.comic);
    expect(prev.disabled).toBe(false);
    expect(next.disabled).toBe(false);
    // At the first page the way back is still shut, counted from the real comic.
    editor.setCurrentPage('p1');
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
  });

  it('does not call the page up for Pages until the strip says it is built (item 5)', () => {
    // The view puts its canvas in the stage, and the page strip is made a
    // breath later, then says it is built. For 📄 Pages the canvas alone is
    // not enough: the tray is built with the strip, and a press answered on
    // the canvas alone lands in a tray that has not wired its listeners yet.
    const editor = start();
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-pages').click();
    expect(asked, 'the canvas alone is not the built tray any more').not.toHaveBeenCalled();
    // The strip arrives and says it is built, as src/main.js has it do.
    editor.pageStrip = fakeStrip(editor);
    expect(asked, 'the strip on the editor is not its word that it is built').not.toHaveBeenCalled();
    shell.stripReady();
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('keeps a kept press when the same comic is loaded again (item 1)', async () => {
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    // The bar's ✏️ before the canvas: kept, and made for the comic on screen.
    document.getElementById('mob-draw').click();
    expect(onDraw).not.toHaveBeenCalled();
    // The box was answered with the comic already on screen: the same comic by
    // its id, so the press is still the child's.
    editor.emit('comic', editor.comic);
    drawPage(editor);
    // The stage watch delivers after this turn, as a browser's does.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(onDraw, 'the press belonged to this comic').toHaveBeenCalledTimes(1);
  });

  it('drops a kept press made for another comic (item 1)', async () => {
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    expect(onDraw).not.toHaveBeenCalled();

    // Another comic is loaded while the press waits: a different comic by its
    // id (the recovery box was answered with it, or a file was opened).
    editor.comic = { id: 'c2', pages: [{ id: 'q1' }, { id: 'q2' }] };
    editor.currentPageId = 'q1';
    editor.emit('comic', editor.comic);

    // The page arrives and the stage watch answers whatever is still waiting.
    drawPage(editor);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(onDraw, 'the press was made for the comic on screen then').not.toHaveBeenCalled();
    // And a press made now is answered at once, so nothing was lost with it.
    document.getElementById('mob-draw').click();
    expect(onDraw).toHaveBeenCalledTimes(1);
  });

  it('counts the pages the moment the strip says it is built, with no `load` to wait for (item 2)', () => {
    // No MutationObserver, so the shell cannot watch the stage and has no
    // word from it; a first visit has no `comic` event either (nothing was
    // saved to open). The page strip is the one piece that knows the page
    // maths is real, and it says so when it is built: the count and the arrows
    // must not stay blank for the whole visit waiting on the window's `load`.
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    const count = document.querySelector('#mob-pages .mob-page-count');
    expect(count.textContent).toBe('');
    expect(document.getElementById('mob-next').disabled).toBe(true);

    // The view puts its canvas in the stage, and src/main.js makes the strip
    // in the same breath - the real one - then gives the shell its word.
    const stage = document.getElementById('stage');
    stage.append(document.createElement('canvas'));
    const view = { stage, thumbnail: () => '' };
    new PageStrip(editor, view, document.getElementById('pages'));
    expect(count.textContent, 'the strip on the editor is not its word').toBe('');
    shell.stripReady();

    expect(count.textContent).toBe('2/3');
    expect(document.getElementById('mob-pages').title).toBe('Pages 2/3');
    expect(document.getElementById('mob-next').disabled).toBe(false);
  });

  it('opens the tray from a Pages press held before the page was drawn (item 1)', () => {
    // A 📄 Pages press made before the page is there must be kept - and then
    // answered into a tray that can hear it. The real strip is built here, as
    // src/main.js builds it: a press flushed into nothing would leave the tray
    // shut and the child staring at a page that never changed.
    const phonelike = (query) => ({
      media: query,
      matches: true,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; },
    });
    window.matchMedia = phonelike;
    try {
      buildPage({ drawn: false });
      const editor = start();
      const el = document.getElementById('pages');
      // The press, made while the view and the strip are still to come.
      document.getElementById('mob-pages').click();
      // There is no tray yet, so a press answered now would go nowhere.
      expect(el.querySelector('.page-thumb')).toBeNull();
      // The recovery box was answered with the comic already on the screen, so
      // the press is still the child's (the same comic by its id).
      editor.emit('comic', editor.comic);

      // src/main.js: the canvas, the real strip, the shell's word that it is built.
      const stage = document.getElementById('stage');
      stage.append(document.createElement('canvas'));
      const strip = new PageStrip(editor, { stage, thumbnail: () => '' }, el);
      shell.stripReady();

      expect(strip.open, 'the tray the press asked for is open').toBe(true);
      expect(el.dataset.open).toBe('true');
      expect(el.querySelector('.pages-count').textContent).toBe('Page 2 of 3');
      expect(el.querySelectorAll('.page-thumb').length).toBe(3);
      expect(document.querySelector('#mob-pages .mob-page-count').textContent).toBe('2/3');
    } finally {
      delete window.matchMedia;
    }
  });

  it('calls the laptop buttons rather than copying what they do', () => {
    const editor = start();
    drawPage(editor);
    const undo = document.getElementById('undo');
    const draw = document.querySelector('#tools button[data-tool="draw"]');
    const onUndo = vi.fn();
    const onDraw = vi.fn();
    undo.addEventListener('click', onUndo);
    draw.addEventListener('click', onDraw);
    document.getElementById('mob-undo').click();
    expect(onUndo).toHaveBeenCalledTimes(1);
    document.getElementById('mob-draw').click();
    expect(onDraw).toHaveBeenCalledTimes(1);
    // A press on the phone's Edit is the laptop's Edit words.
    const words = document.getElementById('edit-words');
    const onWords = vi.fn();
    words.addEventListener('click', onWords);
    document.getElementById('mob-edit').click();
    expect(onWords).toHaveBeenCalledTimes(1);
    expect(editor.currentPageId).toBe('p2');
  });

  it('keeps a press made before the page is drawn, and answers it once it is (S8)', async () => {
    // The shell is set up before the view is made (src/main.js), so on a first
    // visit the bars are on the screen for a moment before the canvas and the
    // page strip are. A press then must not throw and must not be lost.
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);

    expect(() => document.getElementById('mob-draw').click()).not.toThrow();
    expect(() => document.getElementById('mob-pages').click()).not.toThrow();
    expect(() => document.getElementById('mob-add').click()).not.toThrow();
    // Nothing to draw on and nothing listening on the stage yet: the tool and
    // the tray are left alone until the page is there.
    expect(onDraw).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
    // Add's grid is the laptop's own tool rail, drawn before the canvas, so it
    // opens straight away with every tile in it.
    expect(document.getElementById('add-sheet').hidden).toBe(false);
    expect(document.querySelectorAll('#add-sheet #tools button[data-tool]').length).toBe(2);

    // The page is drawn: both kept presses are answered, once each.
    drawPage(editor);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(onDraw).toHaveBeenCalledTimes(1);
    expect(asked).toHaveBeenCalledTimes(1);
    // And a press made now goes straight through, with nothing left waiting.
    document.getElementById('mob-draw').click();
    expect(onDraw).toHaveBeenCalledTimes(2);
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('takes the stage watch off as soon as the canvas is seen (item 4)', () => {
    const made = spyObserver();
    buildPage({ drawn: false });
    const editor = start();
    const watch = made.find((o) => o.target && o.target.id === 'stage');
    expect(watch, 'the shell watches #stage for the canvas').toBeTruthy();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);

    document.getElementById('mob-draw').click();
    expect(onDraw).not.toHaveBeenCalled();
    drawPage(editor);
    watch.fire();
    expect(watch.disconnect, 'the watch has one job, and it is done').toHaveBeenCalledTimes(1);
    expect(onDraw).toHaveBeenCalledTimes(1);
    // A second record, as a browser with a queue delivers: nothing more to do.
    watch.fire();
    expect(onDraw).toHaveBeenCalledTimes(1);
  });

  it('answers a kept press on the strip’s word, not on the editor’s news alone (item 4)', () => {
    const made = spyObserver();
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    expect(onDraw).not.toHaveBeenCalled();

    // The page arrives, and the editor says which comic it holds, but the strip
    // has not said it is built: the canvas and the editor's news are not that
    // word, and a press answered on them would be answered into nothing. The
    // stage watch stays armed, waiting for the strip too.
    drawPage(editor, { ready: false });
    editor.emit('comic', editor.comic);
    expect(onDraw, 'the strip has not said it is built').not.toHaveBeenCalled();
    const watch = made.find((o) => o.target && o.target.id === 'stage');
    expect(watch.disconnect, 'the watch is left for the page to be drawn').not.toHaveBeenCalled();

    // The strip's word: the press is answered, once.
    shell.stripReady();
    expect(onDraw).toHaveBeenCalledTimes(1);
  });

  it('answers a press at once when there is no stage to watch (item 4)', () => {
    buildPage({ drawn: false });
    document.getElementById('stage').remove();
    start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    expect(onDraw, 'nothing could ever say the page is there, so it is answered now').toHaveBeenCalledTimes(1);
  });

  it('holds a press for the strip’s word when the browser has no MutationObserver (item 1)', () => {
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-pages').click();
    // There is still a stage, so a canvas and a strip will still come: the
    // press waits for the strip's own word instead of being answered at once
    // into a tray that is not built yet, which lost it.
    expect(asked, 'the strip has not said it is built').not.toHaveBeenCalled();
    // src/main.js: the canvas, the strip, and the shell's word that it is built.
    drawPage(editor);
    expect(asked, 'the kept press is answered on the strip’s word').toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('answers a held press when the canvas comes after the strip’s word, with no watch (item 1)', async () => {
    // No MutationObserver, and no editor event to ride: the only news the shell
    // gets is the strip's word. A canvas that arrives after that word used to
    // leave a kept press waiting for ever - nothing was watching the stage, and
    // the word had already been said.
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    expect(onDraw, 'no page to draw on yet').not.toHaveBeenCalled();

    // The strip is built and says so, and only after that word does the view
    // put its canvas in the stage.
    editor.pageStrip = fakeStrip(editor);
    shell.stripReady();
    expect(onDraw, 'the canvas is not there yet').not.toHaveBeenCalled();
    document.getElementById('stage').append(document.createElement('canvas'));

    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(onDraw, 'answered on the next turn, once').toHaveBeenCalledTimes(1);
  });

  it('answers a held press even if the canvas never comes, with no watch (item 1)', async () => {
    // The same window with no watch in it: nothing can ever say the page is up,
    // so the strip's word is followed by one more turn that answers the press
    // anyway. A press held for a canvas that never comes is a press lost.
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-pages').click();
    expect(asked).not.toHaveBeenCalled();

    editor.pageStrip = fakeStrip(editor);
    shell.stripReady();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(asked, 'nothing is held for ever').toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('answers a press at once once the fallback has run, with no watch (item 1)', async () => {
    // With no MutationObserver the re-check one turn after the strip's word is
    // the last thing that can answer a kept press. A press made after it used
    // to be kept for an event that could never come, and was held for ever.
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    editor.pageStrip = fakeStrip(editor);
    shell.stripReady();
    // The fallback's turn, with nothing held and no canvas to be had.
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(document.querySelector('#stage canvas'), 'no canvas came').toBeNull();

    // The press made now has nothing left to wait for: it is answered at once,
    // and one press is still one toggle.
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-pages').click();
    expect(asked, 'nothing is held for ever').toHaveBeenCalledTimes(1);
    expect(asked.mock.calls[0][0].detail).toEqual({ toggle: true, from: 'mobile-bar' });
    window.removeEventListener('comic:open-pages', asked);
  });

  it('answers Draw and the arrows on the canvas alone when the strip never says (item 2)', async () => {
    // new PageStrip(...) threw, so stripReady never comes: the canvas is fine,
    // and Draw and ◂ / ▸ act on it. Only 📄 Pages needs the strip's tray.
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    // The view's canvas, and no strip: the constructor threw before it could
    // put itself on the editor or say it was built.
    drawPage();
    expect(editor.pageStrip).toBeUndefined();
    // The editor says which comic it holds, so the arrows are live.
    editor.emit('comic', editor.comic);

    document.getElementById('mob-draw').click();
    expect(onDraw, 'the canvas is there, so Draw is answered on it').toHaveBeenCalledTimes(1);
    // ◂ / ▸ step the page the shell knows how to step.
    document.getElementById('mob-next').click();
    expect(editor.currentPageId).toBe('p3');
    document.getElementById('mob-prev').click();
    expect(editor.currentPageId).toBe('p2');

    // 📄 Pages is still held for the strip's word: its tray is built with the
    // strip, and there is none.
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-pages').click();
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(asked, 'Pages waits for the strip, as it must').not.toHaveBeenCalled();
    window.removeEventListener('comic:open-pages', asked);
  });

  it('releases a Draw and an arrow press held before the canvas when the strip never says (item 1)', () => {
    // `new PageStrip(...)` threw, so there is a canvas and no strip at all, and
    // the strip's word never comes. ✏️ Draw and ◂ / ▸ act on the canvas, so the
    // canvas alone answers them: waiting for the strip's word too held them for
    // ever, and the presses were lost.
    const made = spyObserver();
    buildPage({ drawn: false });
    const editor = start();
    editor.emit('comic', editor.comic);
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    document.getElementById('mob-next').click();
    expect(onDraw, 'no page to draw on yet').not.toHaveBeenCalled();
    expect(editor.currentPageId).toBe('p2');

    // The view's canvas, and no strip: nothing will ever say the page is up.
    drawPage();
    expect(editor.pageStrip).toBeUndefined();
    const watch = made.find((o) => o.target && o.target.id === 'stage');
    expect(watch, 'the shell watches #stage for the canvas').toBeTruthy();
    watch.fire();
    expect(onDraw, 'the canvas is there, so Draw is answered on it').toHaveBeenCalledTimes(1);
    expect(editor.currentPageId, 'and ▸ steps the page, once').toBe('p3');
    // The watch has one job, and it is done - strip or no strip.
    expect(watch.disconnect).toHaveBeenCalledTimes(1);
  });

  it('answers a Draw press made while a Pages press waits after it, not before (item 2)', () => {
    spyObserver();
    buildPage({ drawn: false });
    const editor = start();
    const order = [];
    const onPages = () => order.push('pages');
    const onDraw = () => order.push('draw');
    window.addEventListener('comic:open-pages', onPages);
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);

    // The canvas is in the stage and the strip is on the editor, but it has not
    // said it is built: 📄 Pages is held, waiting for the tray it will open.
    drawPage(editor, { ready: false });
    document.getElementById('mob-pages').click();
    expect(order).toEqual([]);

    // ✏️ Draw is answered by the canvas alone - but it was pressed second, so it
    // waits its turn rather than landing before the press still held.
    document.getElementById('mob-draw').click();
    expect(order, 'the later press does not overtake the one still held').toEqual([]);

    shell.stripReady();
    expect(order, 'both answered, in the order they were made').toEqual(['pages', 'draw']);
    window.removeEventListener('comic:open-pages', onPages);
  });

  it('takes the fallback’s one turn off with the shell (item 3)', async () => {
    // The strip's word and the shell's going away can come in the same turn.
    // The re-check must go with the shell: an answer after destroy() is an
    // answer into a page that no longer has a bar.
    vi.stubGlobal('MutationObserver', undefined);
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    document.getElementById('mob-draw').click();
    expect(onDraw, 'no page to draw on yet').not.toHaveBeenCalled();

    editor.pageStrip = fakeStrip(editor);
    shell.stripReady();
    shell.destroy();

    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(onDraw, 'nothing is answered after the shell is gone').not.toHaveBeenCalled();
  });

  it('holds Draw and Pages together: one tile click and one tray toggle (item 4)', async () => {
    // A child presses ✏️ Draw and then 📄 Pages twice while the page is still
    // coming. Every press is kept, and each button's own rule holds: one tile
    // click for Draw, and one toggle for the pair of Pages presses - two
    // toggles would open the tray and shut it again in the same turn.
    buildPage({ drawn: false });
    const editor = start();
    const onDraw = vi.fn();
    document.querySelector('#tools button[data-tool="draw"]').addEventListener('click', onDraw);
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);

    document.getElementById('mob-draw').click();
    document.getElementById('mob-pages').click();
    document.getElementById('mob-pages').click();
    expect(onDraw, 'nothing to draw on yet').not.toHaveBeenCalled();
    expect(asked, 'no tray to open yet').not.toHaveBeenCalled();

    // The page arrives and the shell is given the strip's word.
    drawPage(editor);
    await new Promise((resolve) => { setTimeout(resolve, 5); });
    expect(onDraw, 'one held Draw, one tile click').toHaveBeenCalledTimes(1);
    expect(asked, 'two held Pages presses, one toggle').toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('keeps one held Pages press per hold, so the tray opens once and stays open (item 2)', () => {
    // A child who presses 📄 Pages twice while the page is still coming
    // asked for the tray once. Two held presses flushed as two toggles opened
    // it and shut it again, and the child saw nothing happen.
    const phonelike = (query) => ({
      media: query,
      matches: true,
      onchange: null,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() { return false; },
    });
    window.matchMedia = phonelike;
    try {
      buildPage({ drawn: false });
      const editor = start();
      document.getElementById('mob-pages').click();
      document.getElementById('mob-pages').click();
      // src/main.js: the canvas, the real strip, the shell's word that it is built.
      const stage = document.getElementById('stage');
      stage.append(document.createElement('canvas'));
      const el = document.getElementById('pages');
      const strip = new PageStrip(editor, { stage, thumbnail: () => '' }, el);
      shell.stripReady();
      expect(strip.open, 'one held press, one toggle: the tray is open').toBe(true);
      expect(el.dataset.open).toBe('true');
      // A press made once the page is up is still one press, one toggle.
      document.getElementById('mob-pages').click();
      expect(strip.open, 'and the next press shuts it, as one press always did').toBe(false);
    } finally {
      delete window.matchMedia;
    }
  });

  it('keeps ◂ and ▸ made before the page is drawn, and steps it once it is (item 3)', async () => {
    buildPage({ drawn: false });
    // Four pages: two kept presses must move two pages, or a press that was
    // dropped would still leave the child on the next page and the test would
    // not notice (item 4).
    const editor = start({ pages: 4 });
    editor.emit('comic', editor.comic);
    document.getElementById('mob-next').click();
    document.getElementById('mob-next').click();
    // Two presses, and not one step through the sample comic the page started
    // with (that step would be lost the moment the real comic opens).
    expect(editor.currentPageId).toBe('p2');
    drawPage(editor);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(editor.currentPageId).toBe('p4');
    // From now on a press steps at once, with nothing left waiting.
    document.getElementById('mob-prev').click();
    expect(editor.currentPageId).toBe('p3');
  });

  it('steps the page with the arrows, and asks for the tray with the label', () => {
    const editor = start();
    drawPage(editor);
    // The comic the editor holds: without its `comic` event the bar counts the
    // sample, and the arrows would be stepping through that one (item 2).
    editor.emit('comic', editor.comic);
    const asked = vi.fn();
    window.addEventListener('comic:open-pages', asked);
    document.getElementById('mob-next').click();
    expect(editor.currentPageId).toBe('p3');
    expect(document.getElementById('mob-pages').textContent).toContain('3/3');
    document.getElementById('mob-prev').click();
    expect(editor.currentPageId).toBe('p2');
    document.getElementById('mob-pages').click();
    expect(asked).toHaveBeenCalledTimes(1);
    window.removeEventListener('comic:open-pages', asked);
  });

  it('keeps one sheet open at a time and says which one', () => {
    start();
    const opened = vi.fn();
    window.addEventListener('comic:sheet-open', opened);
    document.getElementById('mob-add').click();
    expect(document.getElementById('add-sheet').hidden).toBe(false);
    document.getElementById('mob-more').click();
    expect(document.getElementById('add-sheet').hidden).toBe(true);
    expect(document.getElementById('more-sheet').hidden).toBe(false);
    expect(opened).toHaveBeenCalled();
    expect(opened.mock.calls.at(-1)[0].detail.id).toBe('more');
    window.removeEventListener('comic:sheet-open', opened);
  });

  it('closes the Add grid once a tool is picked', () => {
    start();
    document.getElementById('mob-add').click();
    document.querySelector('#tools button[data-tool="bubble"]').click();
    expect(document.getElementById('add-sheet').hidden).toBe(true);
  });

  it('shows the phone Edit button after a caption is picked, whatever order the listeners run in (S7)', async () => {
    const editor = start();
    const words = document.getElementById('edit-words');
    const edit = document.getElementById('mob-edit');
    // main.js builds the shell before it builds the words button, so the
    // shell's own `selection` listener runs first - while #edit-words is still
    // hidden - and setupEditWords (src/ui/editWords.js) unhides it straight
    // after. The bar must follow the element itself, not the event.
    let selected = false;
    editor.on('selection', () => { words.hidden = !selected; });
    expect(edit.hidden).toBe(true);
    selected = true;
    editor.emit('selection', ['text-1']);
    expect(words.hidden).toBe(false);
    await Promise.resolve();
    expect(edit.hidden).toBe(false);
    // And it goes away again when nothing is picked.
    selected = false;
    editor.emit('selection', []);
    await Promise.resolve();
    expect(edit.hidden).toBe(true);
  });

  it('follows the words button itself, wherever it has been moved to (S7)', async () => {
    const editor = start();
    const words = document.getElementById('edit-words');
    const edit = document.getElementById('mob-edit');
    // The shell moves the laptop's buttons into its own menus, so the words
    // button's `hidden` can change while it sits outside every place the shell
    // watches. The bar must follow the button, not the menu it happened to be
    // in when the shell was built.
    words.remove();
    document.body.append(words);
    words.hidden = false;
    await Promise.resolve();
    expect(edit.hidden).toBe(false);
    words.hidden = true;
    await Promise.resolve();
    expect(edit.hidden).toBe(true);
    expect(editor.currentPageId).toBe('p2');
  });

  it('puts everything back for a laptop, and can go on again', () => {
    const topbar = document.querySelector('.topbar-actions');
    const order = [...topbar.children].map((node) => node.id || node.className);
    start();
    expect(document.querySelector('.topbar-actions').children.length).toBeLessThan(order.length);
    size = { width: 1366, height: 768 };
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.dataset.phone).toBeUndefined();
    expect(document.getElementById('mobile-bar').hidden).toBe(true);
    expect([...topbar.children].map((node) => node.id || node.className)).toEqual(order);
    expect(document.getElementById('tools-wrap').parentElement).toBe(document.body);
    // Back to a phone: it can be put on again after being taken off.
    size = { width: 844, height: 390 };
    window.dispatchEvent(new Event('resize'));
    expect(document.documentElement.dataset.phone).toBe('landscape');
    expect(document.getElementById('more-sheet').contains(document.getElementById('my-comics'))).toBe(true);
  });
});
