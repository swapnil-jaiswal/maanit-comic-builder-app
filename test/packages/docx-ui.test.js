/**
 * The Word box, and the door that opens it (src/packages/docx/box.js,
 * src/packages/pdf/index.js).
 *
 * What a child sees and touches: no Word tile in the rail at all, one line
 * under the PDF box's own buttons, and then the paper choice shared with the
 * PDF box, one tick box that starts off, the plain line about the file, and
 * "📝 Save Word" / "Cancel". Then what the dialog hands the writer: the comic,
 * the chosen paper, one page at a time, the tick box's overlay or null, a
 * signal Cancel can stop, and finally a .docx Blob offered under the comic's
 * safe name. And the door itself: what it shuts while the Word box is on its
 * way, and what it leaves alone.
 *
 * Why this file brings its own window instead of using vitest's jsdom
 * environment (named by a pragma at the top of the other dialog tests):
 * the package imports ./writer.js inside the click handler, and the web
 * transform vitest uses for a jsdom test refuses to transform a module whose
 * import it cannot resolve, while the node transform leaves a dynamic import
 * alone until it is called -- which is exactly the laziness these tests are
 * about. So a jsdom window is made here and put on the globals first, and the
 * package is imported after it exists.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  url: 'https://comic-studio.test/',
});
const win = dom.window;
if (typeof win.HTMLDialogElement.prototype.showModal !== 'function') {
  // jsdom has no working <dialog>, like an old browser: stand in for it.
  win.HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  win.HTMLDialogElement.prototype.close = function close() { this.open = false; };
}
for (const name of [
  'window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'HTMLDialogElement',
  'Element', 'Node', 'CustomEvent', 'Event', 'EventTarget',
]) {
  // defineProperty: newer Node has read-only window/document/navigator globals
  // of its own, and a plain assignment to one throws.
  Object.defineProperty(globalThis, name, { value: win[name], configurable: true, writable: true });
}

/** What the other pieces hand back; each test sets its own. */
const state = {
  buildDocx: vi.fn(),
  buildPdfBlob: vi.fn(),
  makeOverlay: vi.fn(),
  offerFile: vi.fn(),
  openWordDialog: vi.fn(),
  renderPageBlob: vi.fn(),
};

/** The Word box's real open, so the door can be handed a stub that throws. */
let realOpenWordDialog = () => {};

vi.doMock(new URL('../../src/packages/docx/box.js', import.meta.url).href, async (importOriginal) => {
  const real = await importOriginal();
  realOpenWordDialog = real.openWordDialog;
  // Everything else is the box itself; only the one call the PDF box makes
  // goes through this file's own stub, so a test can make it throw AFTER the
  // PDF box has closed (the failure that has no dialog line left to use).
  return { ...real, openWordDialog: (...args) => state.openWordDialog(...args) };
});

// A URL, not a relative path: only the resolved module id matches what the
// package's own `await import('./writer.js')` asks for.
vi.doMock(new URL('../../src/packages/docx/writer.js', import.meta.url).href, () => ({
  buildDocx: (...args) => state.buildDocx(...args),
}));
vi.doMock(new URL('../../src/packages/docx/overlay.js', import.meta.url).href, () => ({
  makeOverlay: (...args) => state.makeOverlay(...args),
}));
vi.doMock(new URL('../../src/packages/pdf/writer.js', import.meta.url).href, async (importOriginal) => ({
  ...(await importOriginal()),
  buildPdfBlob: (...args) => state.buildPdfBlob(...args),
}));
vi.doMock(new URL('../../src/packages/export/pages.js', import.meta.url).href, () => ({
  renderPageBlob: (...args) => state.renderPageBlob(...args),
}));
vi.doMock(new URL('../../src/core/shareFile.js', import.meta.url).href, async (importOriginal) => ({
  ...(await importOriginal()),
  offerFile: (...args) => state.offerFile(...args),
}));

const { registry } = await import('../../src/core/registry.js');
const { Editor } = await import('../../src/core/editor.js');
const { createComic, createPage } = await import('../../src/format/comic.js');
await import('../../src/packages/pdf/index.js');
await import('../../src/packages/docx/box.js');

const PDF_TOOL = 'export-pdf';
const TICK_TEXT = 'Words you can change inside the bubbles — best in Word on a computer';
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const DOOR = '📝 Save as Word';

/** The dialog on the page, or null. */
const dialog = () => document.querySelector('dialog.pdf-dialog');

/** A button in the open dialog by its exact words. */
function button(words) {
  return [...dialog().querySelectorAll('button')].find((b) => b.textContent === words) || null;
}

const paperBtn = (name) => button(name);
const makeBtn = () => button('📝 Save Word');
/** Cancel is the same button as Stop: it says what it does. */
const cancelBtn = () => button('Cancel') || button('✖ Stop');
const tickBox = () => dialog().querySelector('.docx-tick-box');
const statusText = () => dialog().querySelector('.pdf-status').textContent;

/** A comic of `pages` empty story pages, titled so the name is predictable. */
function makeEditor({ title = 'My Comic!', pages = 2 } = {}) {
  const comic = createComic(title);
  comic.pages = Array.from({ length: pages }, (_, i) => createPage('story', '1'));
  return new Editor({ comic });
}

/** Open the PDF box from the rail, as a click does. */
function openPdf(editor) {
  registry.get(PDF_TOOL).activate(editor);
}

/** Open the Word box the way a child does: the PDF box, then its Word door. */
async function openWord(editor) {
  openPdf(editor);
  button(DOOR).click();
  await settle();
}

/** The rail's own tile, as renderToolRail draws it (button.dataset.tool). */
function railTile() {
  const nav = document.createElement('nav');
  nav.id = 'tools';
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.dataset.tool = 'export-pdf';
  tile.textContent = '📄 Save PDF';
  nav.append(tile);
  document.body.append(nav);
  return tile;
}

/** The phone's Add button, as src/ui/mobileShell.js builds it: id, no class. */
function phoneAddButton() {
  const add = document.createElement('button');
  add.type = 'button';
  add.id = 'mob-add';
  add.textContent = '➕ Add';
  document.body.append(add);
  return add;
}

/** Let every pending promise and timeout settle. */
async function settle(times = 4) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
  state.buildDocx = vi.fn(async () => new Blob(['zip'], { type: DOCX_TYPE }));
  state.buildPdfBlob = vi.fn(() => new Blob(['pdf'], { type: 'application/pdf' }));
  state.makeOverlay = vi.fn(() => () => ({ xml: '' }));
  state.offerFile = vi.fn(() => null);
  // The real Word box, unless a test says its open throws.
  state.openWordDialog = vi.fn((...args) => realOpenWordDialog(...args));
  state.renderPageBlob = vi.fn(async () => new Blob(['page'], { type: 'image/jpeg' }));
});

afterEach(() => {
  // Close through the package's own Cancel, not by deleting the node: the
  // package remembers the open box, and a box taken away behind its back
  // would leave the next test pressing a button that is no longer there.
  const shown = dialog();
  if (!shown) return;
  const cancel = [...shown.querySelectorAll('button')]
    .find((b) => b.textContent === 'Cancel' || b.textContent === '✖ Stop' || b.textContent === 'Close');
  if (cancel) cancel.click();
});

describe('the rail', () => {
  it('has no Word tile of its own', () => {
    // A rail of exactly 22 tools is what the laptop is held to: the Word box
    // is a door inside the PDF box, not a tool beside it.
    expect(registry.get('export-docx')).toBeFalsy();
    const page = registry.list().filter((t) => t.group === 'page').map((t) => t.id);
    expect(page).toEqual(['export-pdf', 'print']);
  });

  it('carries no Word label or icon anywhere in the registry', () => {
    for (const tool of registry.list()) {
      expect(tool.id).not.toBe('export-docx');
      expect(tool.label).not.toBe('Save Word');
    }
  });
});

describe('the door in the PDF box', () => {
  it('offers the Word file under the PDF’s own buttons', () => {
    openPdf(makeEditor());
    expect(dialog()).toBeTruthy();
    expect(button('📄 Make PDF')).toBeTruthy();
    // One line, then one button, under the buttons the PDF box has always had.
    expect(dialog().querySelector('.pdf-divider')).toBeTruthy();
    expect(dialog().textContent).toContain('Want a Word file instead?');
    expect(button(DOOR)).toBeTruthy();
    const buttons = [...dialog().querySelectorAll('button')];
    expect(buttons.indexOf(button(DOOR))).toBeGreaterThan(buttons.indexOf(button('Close')));
  });

  it('is named as both files in the dialog’s own label', () => {
    openPdf(makeEditor());
    // One box, two files: a screen reader that reads the name first hears the
    // Word line too, rather than a name that leaves it out.
    expect(dialog().getAttribute('aria-label')).toBe('Save as PDF or Word');
  });

  it('puts the status line under "📄 Make PDF", before the Word door', () => {
    openPdf(makeEditor());
    const nodes = [...dialog().children];
    const make = nodes.indexOf(button('📄 Make PDF'));
    const status = nodes.findIndex((node) => node.classList.contains('pdf-status'));
    const divider = nodes.indexOf(dialog().querySelector('.pdf-divider'));
    // "Making page 3 of 15…" belongs to the button that was pressed, not to the
    // line offering a different kind of file.
    expect(status).toBeGreaterThan(make);
    expect(status).toBeLessThan(divider);
  });

  it('takes no colour, border or shadow of its own beyond the one divider', () => {
    const source = readFileSync(join(process.cwd(), 'src/packages/pdf/index.js'), 'utf8');
    const added = source.slice(source.indexOf('.pdf-divider'), source.indexOf('.pdf-print-frame'));
    expect(added).toContain('border-top: 2px solid #2f2a3f');
    expect(added).not.toMatch(/box-shadow|background:/);
  });

  it('closes the PDF box and opens the Word box when it is pressed', async () => {
    await openWord(makeEditor());
    const shown = document.querySelectorAll('dialog.pdf-dialog');
    expect(shown).toHaveLength(1);
    expect(button('📄 Make PDF')).toBeNull();
    expect(tickBox()).toBeTruthy();
    expect(dialog().querySelector('.pdf-dialog-title').textContent).toBe('📝 Save as Word');
  });

  it('leaves the rail’s tile alone when the Word box opens in its place', async () => {
    const tile = railTile();
    const focus = vi.spyOn(tile, 'focus');
    await openWord(makeEditor());
    // The Word box puts the focus on its own first button: the tile must not be
    // focused first only to have the focus taken off it again.
    expect(focus).not.toHaveBeenCalled();
    expect(dialog().querySelector('.pdf-dialog-title').textContent).toBe('📝 Save as Word');
  });
});

describe('the door while the Word box is on its way', () => {
  // The door's press starts a fetch of another module, and on a slow phone that
  // is a visible wait. Every test here presses the door and then acts BEFORE the
  // fetch has finished: the click handler is suspended on its own await, so a
  // press, a second press or a closed box all arrive while it is still pending.

  it('opens nothing when Close is pressed while the Word box is being fetched', async () => {
    openPdf(makeEditor());
    button(DOOR).click();
    // Nothing is running yet, so Close still says what it does.
    expect(button('Close')).toBeTruthy();
    expect(button('✖ Stop')).toBeNull();
    button('Close').click();
    await settle();
    // The box was closed before the fetch came back, so the Word box must not
    // open behind the child's back.
    expect(document.querySelector('dialog.pdf-dialog')).toBeNull();
  });

  it('leaves the focus on the rail’s Save PDF tile when Close is pressed during the fetch', async () => {
    const tile = railTile();
    openPdf(makeEditor());
    button(DOOR).click();
    button('Close').click();
    await settle();
    // The box was opened from that tile: shutting it while another file is
    // still on its way leaves the keyboard where it started, not on the page.
    expect(document.activeElement).toBe(tile);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('says so on the app’s message line when the Word box cannot be built', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const tile = railTile();
    /** What the app's own line was told. @type {Array<string>} */
    const said = [];
    /** The raw detail, so a test can see the flags the line was handed. */
    const details = [];
    const listen = (event) => {
      const detail = event.detail;
      details.push(detail);
      said.push(typeof detail === 'string' ? detail : detail && detail.message);
    };
    document.addEventListener('app-message', listen);
    try {
      state.openWordDialog.mockImplementation(() => {
        throw new Error('no room for a box');
      });
      openPdf(makeEditor());
      button(DOOR).click();
      await settle();
      // The PDF box has already gone by then, so its own status line cannot
      // say anything: the child is told on the app's main message line.
      expect(said).toContain('The Word box could not open. Please try again.');
      expect(dialog()).toBeNull();
      // Nothing was drawn: the focus goes back to the tile that opened the box,
      // not to the top of the page.
      expect(document.activeElement).toBe(tile);
      // The box that could have said this has gone, so the line holds until ✖
      // rather than fading after six seconds over an empty dialog.
      const word = details.find(
        (detail) => detail && detail.message === 'The Word box could not open. Please try again.',
      );
      expect(word && word.sticky).toBe(true);
    } finally {
      document.removeEventListener('app-message', listen);
    }
  });

  it('will not start making a PDF while the Word box is being fetched', async () => {
    openPdf(makeEditor());
    const make = button('📄 Make PDF');
    button(DOOR).click();
    // Both doors are shut for the wait, and the paper cannot change under it.
    expect(make.disabled).toBe(true);
    expect(paperBtn('A4').disabled).toBe(true);
    make.click();
    await settle();
    expect(state.renderPageBlob).not.toHaveBeenCalled();
    expect(state.buildPdfBlob).not.toHaveBeenCalled();
  });

  it('leaves one dialog on screen when the rail opens the PDF box again', async () => {
    const editor = makeEditor();
    openPdf(editor);
    button(DOOR).click();
    // The rail's own press: the box closes, and a second press opens a fresh one.
    openPdf(editor);
    openPdf(editor);
    await settle();
    const shown = document.querySelectorAll('dialog.pdf-dialog');
    expect(shown).toHaveLength(1);
    // The fresh PDF box, not a Word box over it, and nothing left to close.
    expect(button('📄 Make PDF')).toBeTruthy();
    expect(button(DOOR)).toBeTruthy();
  });
});

describe('Save PDF itself', () => {
  it('still makes its own PDF, with its own paper and its own name', async () => {
    const pdf = new Blob(['pdf'], { type: 'application/pdf' });
    state.buildPdfBlob.mockReturnValue(pdf);
    const editor = makeEditor({ title: 'JJ & Mikey!', pages: 2 });
    openPdf(editor);
    paperBtn('Letter').click();
    button('📄 Make PDF').click();
    await settle(6);

    expect(state.renderPageBlob).toHaveBeenCalledTimes(2);
    expect(state.buildPdfBlob).toHaveBeenCalledTimes(1);
    const [pictures, paper, title] = state.buildPdfBlob.mock.calls[0];
    expect(pictures).toHaveLength(2);
    expect(paper).toBe('letter');
    expect(title).toBe('JJ & Mikey!');
    expect(state.buildDocx).not.toHaveBeenCalled();
    const [blob, name] = state.offerFile.mock.calls[0];
    expect(blob).toBe(pdf);
    expect(name).toBe('jj-mikey.pdf');
    expect(statusText()).toContain('Saved ✓');
  });

  it('says which page it is making, as it always has', async () => {
    const seen = [];
    state.renderPageBlob.mockImplementation(async () => {
      seen.push(statusText());
      return new Blob(['page'], { type: 'image/jpeg' });
    });
    openPdf(makeEditor({ pages: 3 }));
    button('📄 Make PDF').click();
    await settle(6);
    expect(seen).toEqual(['Making page 1 of 3…', 'Making page 2 of 3…', 'Making page 3 of 3…']);
  });
});

describe('the box it opens', () => {
  it('shows the paper choice and the tick box, with the tick box off', async () => {
    await openWord(makeEditor());
    expect(dialog()).toBeTruthy();
    expect(paperBtn('A4')).toBeTruthy();
    expect(paperBtn('Letter')).toBeTruthy();
    expect(tickBox()).toBeTruthy();
    expect(tickBox().checked).toBe(false);
    expect(dialog().textContent).toContain(TICK_TEXT);
  });

  it('says plainly what the file is, and offers Save and Cancel', async () => {
    await openWord(makeEditor());
    expect(dialog().textContent).toContain('A file a grown-up can open in Word, Google Docs or Pages.');
    expect(dialog().textContent).toContain('all the words are at the end, ready to change');
    expect(makeBtn()).toBeTruthy();
    expect(cancelBtn()).toBeTruthy();
    expect(cancelBtn().textContent).toBe('Cancel');
  });

  it('borrows the PDF box\'s own classes, so the two look alike', async () => {
    await openWord(makeEditor());
    for (const className of ['pdf-dialog-title', 'pdf-label', 'pdf-paper-row', 'pdf-action', 'pdf-close', 'pdf-status']) {
      expect(dialog().querySelector(`.${className}`), className).toBeTruthy();
    }
  });

  it('closes when Cancel is pressed', async () => {
    await openWord(makeEditor());
    cancelBtn().click();
    expect(dialog()).toBeNull();
  });
});

describe('where the focus goes when the box closes', () => {
  it('goes back to the rail’s Save PDF tile on a laptop', async () => {
    const tile = railTile();
    await openWord(makeEditor());
    cancelBtn().click();
    // The box was opened from that tile, so the keyboard starts there again
    // rather than at the top of the page.
    expect(document.activeElement).toBe(tile);
  });

  it('goes back to the tile when the box is cancelled with Esc', () => {
    const tile = railTile();
    openPdf(makeEditor());
    const esc = new Event('cancel', { cancelable: true });
    dialog().dispatchEvent(esc);
    // Esc is the keyboard's own way out of a dialog: it shuts the box the same
    // way its Close button does, and the focus follows it back to the tile.
    expect(esc.defaultPrevented).toBe(true);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(tile);
  });

  it('never hands the click event to close, where it would be read as options', () => {
    const source = readFileSync(join(process.cwd(), 'src/packages/pdf/index.js'), 'utf8');
    // close({ handOver }) reads its first argument as options, so a listener
    // passed straight in hands it a MouseEvent instead.
    expect(source).toContain("closeBtn.addEventListener('click', () => close());");
    const cancel = source.slice(
      source.indexOf("dialog.addEventListener('cancel'"),
      source.indexOf('// "📝 Save as Word"'),
    );
    expect(cancel).toMatch(/close\(\)/);
    expect(cancel).not.toMatch(/close\(\s*e\s*\)/);
  });

  it('goes to the Add button on a phone, where the rail is the Add grid', async () => {
    document.documentElement.setAttribute('data-phone', 'portrait');
    try {
      const tile = railTile();
      const add = phoneAddButton();

      await openWord(makeEditor());
      cancelBtn().click();
      expect(document.activeElement).toBe(add);
      expect(document.activeElement).not.toBe(tile);
    } finally {
      document.documentElement.removeAttribute('data-phone');
    }
  });

  it('goes to the phone’s Add button when the PDF box is shut during the fetch', async () => {
    document.documentElement.setAttribute('data-phone', 'portrait');
    try {
      const add = phoneAddButton();
      openPdf(makeEditor());
      button(DOOR).click();
      button('Close').click();
      await settle();
      expect(document.activeElement).toBe(add);
    } finally {
      document.documentElement.removeAttribute('data-phone');
    }
  });

  it('asks for the Add button by the id the shell gives it, not by a class', async () => {
    document.documentElement.setAttribute('data-phone', 'portrait');
    try {
      // A class-only button is what a `.mob-add` fallback would have found:
      // the shell makes #mob-add with no class (src/ui/mobileShell.js), so a
      // box that only asks by class is looking for something that is not there.
      const decoy = phoneAddButton();
      decoy.removeAttribute('id');
      decoy.className = 'mob-add';
      await openWord(makeEditor());
      cancelBtn().click();
      expect(document.activeElement).not.toBe(decoy);
    } finally {
      document.documentElement.removeAttribute('data-phone');
    }
  });
});

describe('the paper choice', () => {
  it('is the PDF dialog\'s own remembered choice', async () => {
    window.localStorage.setItem('comic-studio:paper', 'letter');
    await openWord(makeEditor());
    expect(paperBtn('Letter').getAttribute('aria-pressed')).toBe('true');
    expect(paperBtn('A4').getAttribute('aria-pressed')).toBe('false');

    paperBtn('A4').click();
    expect(paperBtn('A4').getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('comic-studio:paper')).toBe('a4');
  });

  it('is the same storage key the PDF dialog reads', () => {
    const pdf = readFileSync(join(process.cwd(), 'src/packages/pdf/index.js'), 'utf8');
    const docx = readFileSync(join(process.cwd(), 'src/packages/docx/box.js'), 'utf8');
    expect(pdf).toContain("const PAPER_KEY = 'comic-studio:paper';");
    expect(docx).toContain("const PAPER_KEY = 'comic-studio:paper';");
  });
});

describe('"📝 Save Word"', () => {
  it('hands the writer the comic, the chosen paper and no overlay', async () => {
    const editor = makeEditor();
    await openWord(editor);
    paperBtn('Letter').click();
    makeBtn().click();
    await settle();

    expect(state.buildDocx).toHaveBeenCalledTimes(1);
    const [comic, options] = state.buildDocx.mock.calls[0];
    expect(comic).toBe(editor.comic);
    expect(options.paper).toBe('letter');
    expect(options.overlay).toBeNull();
    expect(typeof options.renderPage).toBe('function');
    expect(options.signal.aborted).toBe(false);
    // No overlay is even loaded, let alone made, with the tick box off.
    expect(state.makeOverlay).not.toHaveBeenCalled();
  });

  it('hands the writer the overlay when the tick box is ticked', async () => {
    const editor = makeEditor();
    const overlay = vi.fn(() => ({ xml: '' }));
    state.makeOverlay.mockReturnValue(overlay);
    await openWord(editor);
    tickBox().checked = true;
    makeBtn().click();
    await settle();

    expect(state.makeOverlay).toHaveBeenCalledTimes(1);
    const [comic, options] = state.makeOverlay.mock.calls[0];
    expect(comic).toBe(editor.comic);
    // The overlay is fitted with the canvas measure the page was drawn with:
    // a function that answers with a measure per object, not a fixed guess.
    expect(typeof options.measureFor).toBe('function');
    const [, writerOptions] = state.buildDocx.mock.calls[0];
    expect(writerOptions.overlay).toBe(overlay);
  });

  it('says which page is being made, by the writer\'s own 1-based number', async () => {
    state.buildDocx.mockImplementation(async (comic, { onProgress }) => {
      // The writer's contract: "page 1" for the first page, before it is drawn.
      onProgress(1, 3);
      expect(statusText()).toBe('Making page 1 of 3…');
      onProgress(3, 3);
      expect(statusText()).toBe('Making page 3 of 3…');
      return new Blob(['zip'], { type: DOCX_TYPE });
    });
    await openWord(makeEditor({ pages: 3 }));
    makeBtn().click();
    await settle();

    expect(state.buildDocx).toHaveBeenCalledTimes(1);
    expect(statusText()).toContain('Saved ✓ 3 pages are in your downloads.');
  });

  it('offers a .docx Blob under the comic\'s safe name', async () => {
    const file = new Blob(['zip'], { type: DOCX_TYPE });
    const editor = makeEditor({ title: 'JJ & Mikey!' });
    state.buildDocx.mockResolvedValue(file);
    await openWord(editor);
    makeBtn().click();
    await settle();

    expect(state.offerFile).toHaveBeenCalledTimes(1);
    const [blob, name, options] = state.offerFile.mock.calls[0];
    expect(blob).toBe(file);
    expect(name).toBe('jj-mikey.docx');
    expect(options.title).toBe('JJ & Mikey!');
  });

  it('says so when the writer fails, and stays open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.buildDocx.mockRejectedValue(new Error('no room'));
    await openWord(makeEditor());
    makeBtn().click();
    await settle();

    expect(statusText()).toBe('Sorry, the Word file did not work. Try again?');
    expect(dialog()).toBeTruthy();
  });

  it('says so when the comic has no pages, without asking the writer', async () => {
    const editor = makeEditor();
    // The editor needs a page to stand on; the comic itself can still be empty.
    editor.comic.pages.length = 0;
    await openWord(editor);
    makeBtn().click();
    await settle();

    expect(statusText()).toBe('This comic has no pages yet.');
    expect(state.buildDocx).not.toHaveBeenCalled();
  });
});

describe('the Stop button', () => {
  it('turns Cancel into Stop while the file is being made', async () => {
    let finish;
    state.buildDocx.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await openWord(makeEditor());
    makeBtn().click();
    await settle();

    const stop = button('✖ Stop');
    expect(stop).toBeTruthy();
    expect(makeBtn().disabled).toBe(true);
    expect(tickBox().disabled).toBe(true);
    expect(paperBtn('A4').disabled).toBe(true);

    finish(new Blob(['zip'], { type: DOCX_TYPE }));
    await settle();
    expect(button('Cancel')).toBeTruthy();
  });

  it('stops the build, closing the box and aborting the writer', async () => {
    /** @type {AbortSignal | null} */
    let seen = null;
    state.buildDocx.mockImplementation((comic, { signal }) => new Promise((resolve, reject) => {
      seen = signal;
      signal.addEventListener('abort', () => reject(new Error('stopped')));
    }));
    await openWord(makeEditor());
    makeBtn().click();
    await settle();
    expect(seen.aborted).toBe(false);

    button('✖ Stop').click();
    await settle();
    expect(seen.aborted).toBe(true);
    expect(dialog()).toBeNull();
    expect(state.offerFile).not.toHaveBeenCalled();
  });
});

describe('what is loaded, and when', () => {
  it('fetches the writer and the overlay inside the click, never at the top', () => {
    const source = readFileSync(join(process.cwd(), 'src/packages/docx/box.js'), 'utf8');
    // No top-level import of either parallel piece: a static one would put the
    // whole .docx writer on the app's first load.
    expect(source).not.toMatch(/^\s*import\s[^;]*from\s*['"]\.\/writer\.js['"]/m);
    expect(source).not.toMatch(/^\s*import\s[^;]*from\s*['"]\.\/overlay\.js['"]/m);
    // Both are fetched, awaited, in the click handler.
    const click = source.indexOf("makeBtn.addEventListener('click'");
    expect(click).toBeGreaterThan(-1);
    expect(source.indexOf("await import('./writer.js')")).toBeGreaterThan(click);
    expect(source.indexOf("await import('./overlay.js')")).toBeGreaterThan(click);
  });

  it('keeps the Word box out of the packages the app loads at startup', () => {
    const main = readFileSync(join(process.cwd(), 'src/main.js'), 'utf8');
    // The one glob that loads the packages at startup names index.js. The Word
    // box is box.js, so nothing in src/packages/docx is fetched until the door
    // inside the PDF box is pressed.
    expect(main).toContain("import.meta.glob('./packages/*/index.js')");
    const packages = join(process.cwd(), 'src/packages');
    const withIndex = readdirSync(packages, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => existsSync(join(packages, name, 'index.js')));
    expect(withIndex).not.toContain('docx');
    expect(existsSync(join(packages, 'docx', 'index.js'))).toBe(false);
    expect(existsSync(join(packages, 'docx', 'box.js'))).toBe(true);
  });

  it('fetches the Word box from the PDF box only when its door is pressed', () => {
    const source = readFileSync(join(process.cwd(), 'src/packages/pdf/index.js'), 'utf8');
    // Nothing static from ../docx: a child who saves a PDF downloads no writer.
    expect(source).not.toMatch(/^\s*import\s[^;]*from\s*['"]\.\.\/docx\//m);
    const door = source.indexOf("wordBtn.addEventListener('click'");
    expect(door).toBeGreaterThan(-1);
    expect(source.indexOf("await import('../docx/box.js')")).toBeGreaterThan(door);
  });

  it('has one way in: the door, and no second-call branch in the box', () => {
    // Only the door opens the Word box, and it shuts the PDF box first, so the
    // old "a second call closes the box that is already open" branch could never
    // run: it is gone rather than kept alive by a test that cannot reach it.
    const source = readFileSync(join(process.cwd(), 'src/packages/docx/box.js'), 'utf8');
    expect(source).not.toContain('closeOpenDialog');
  });
});

describe('a 390 x 844 phone', () => {
  it('fits the box in the screen', async () => {
    await openWord(makeEditor());
    // The shell caps and scrolls every dialog on a phone (src/ui/mobile-dialogs.css),
    // which is what this box relies on rather than a size of its own.
    const shell = readFileSync(join(process.cwd(), 'src/ui/mobile-dialogs.css'), 'utf8');
    expect(shell).toMatch(/dialog\[open\]\s*\{[^}]*max-height:\s*calc\(100dvh - 24px\)/);
    expect(shell).toMatch(/dialog\[open\]\s*\{[^}]*overflow-y:\s*auto/);

    expect(dialog().tagName).toBe('DIALOG');
    for (const node of dialog().querySelectorAll('*')) {
      expect(node.getAttribute('style'), `no inline size on ${node.tagName}`).toBeNull();
    }

    // .pdf-dialog is min(420px, 92vw) with 22px of side padding: at 390 px the
    // words get 346 px, and 18 px system-ui is about half an em a letter, so
    // no single word may be longer than that or the box would scroll sideways.
    const room = 390 - 2 * 22;
    const words = dialog().textContent.split(/\s+/).filter(Boolean);
    for (const word of words) expect(word.length * 9, word).toBeLessThan(room);
  });

  it('gives the tick box a row that wraps under itself, not under the tick', async () => {
    const css = readFileSync(join(process.cwd(), 'src/packages/docx/docx.css'), 'utf8');
    expect(css).toMatch(/\.docx-tick\s*\{[^}]*display:\s*flex/);
    expect(css).toMatch(/\.docx-tick\s*\{[^}]*align-items:\s*flex-start/);
    expect(css).toMatch(/\.docx-tick\s*\{[^}]*gap:\s*10px/);
    expect(css).toMatch(/\.docx-tick-box\s*\{[^}]*width:\s*24px/);
    expect(css).toMatch(/\.docx-tick span\s*\{[^}]*flex:\s*1 1 auto/);
    // No colour, border or shadow of its own: the PDF box's look, whole.
    expect(css).not.toMatch(/(^|[^-])color\s*:/);
    expect(css).not.toMatch(/border\s*:/);
    expect(css).not.toMatch(/box-shadow\s*:/);
  });
});
