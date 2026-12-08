/**
 * The "📝 Save Word" tool and its dialog (src/packages/docx/index.js).
 *
 * What a child sees and touches: the tool right after Save PDF, the paper
 * choice shared with the PDF box, one tick box that starts off, the plain
 * line about the file, and "Make the Word file" / "Cancel". Then what the
 * dialog hands the writer: the comic, the chosen paper, one page at a time,
 * the tick box's overlay or null, a signal Cancel can stop, and finally a
 * .docx Blob offered under the comic's safe name.
 *
 * Why this file brings its own window instead of using vitest's jsdom
 * environment (named by a pragma at the top of the other dialog tests):
 * the package imports ./writer.js inside the click handler, and that file is
 * piece docx-a's, written in parallel and not in this tree yet. The web
 * transform vitest uses for a jsdom test refuses to transform a module whose
 * import it cannot resolve, while the node transform leaves a dynamic import
 * alone until it is called -- which is exactly the laziness these tests are
 * about. So a jsdom window is made here and put on the globals first, and the
 * package is imported after it exists.
 */
import { readFileSync } from 'node:fs';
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

/** What the two parallel pieces hand back; each test sets its own. */
const state = {
  buildDocx: vi.fn(),
  makeOverlay: vi.fn(),
  offerFile: vi.fn(),
};

// A URL, not a relative path: only the resolved module id matches what the
// package's own `await import('./writer.js')` asks for, and neither file is in
// the tree yet, so nothing else can tell vitest where to look.
vi.doMock(new URL('../../src/packages/docx/writer.js', import.meta.url).href, () => ({
  buildDocx: (...args) => state.buildDocx(...args),
}));
vi.doMock(new URL('../../src/packages/docx/overlay.js', import.meta.url).href, () => ({
  makeOverlay: (...args) => state.makeOverlay(...args),
}));
vi.doMock(new URL('../../src/core/shareFile.js', import.meta.url).href, async (importOriginal) => ({
  ...(await importOriginal()),
  offerFile: (...args) => state.offerFile(...args),
}));

const { registry } = await import('../../src/core/registry.js');
const { Editor } = await import('../../src/core/editor.js');
const { createComic, createPage } = await import('../../src/format/comic.js');
// The PDF package registers "📄 Save PDF" (order 52) and "🖨️ Print" (54), so
// this box is checked against the tools a child really sees.
await import('../../src/packages/pdf/index.js');
await import('../../src/packages/docx/index.js');

const TOOL = 'export-docx';
const TICK_TEXT = 'Words you can change inside the bubbles — best in Word on a computer';
const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** The dialog on the page, or null. */
const dialog = () => document.querySelector('dialog.pdf-dialog');

/** A button in the open dialog by its exact words. */
function button(words) {
  return [...dialog().querySelectorAll('button')].find((b) => b.textContent === words) || null;
}

const paperBtn = (name) => button(name);
const makeBtn = () => button('Make the Word file');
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

/** Open the box from the tool, as a click on the rail does. */
function open(editor) {
  registry.get(TOOL).activate(editor);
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
  state.makeOverlay = vi.fn(() => () => ({ xml: '' }));
  state.offerFile = vi.fn(() => null);
});

afterEach(() => {
  // Close through the package's own Cancel, not by deleting the node: the
  // package remembers the open box, and a box taken away behind its back
  // would leave the next test pressing a button that is no longer there.
  const shown = dialog();
  if (!shown) return;
  const cancel = [...shown.querySelectorAll('button')]
    .find((b) => b.textContent === 'Cancel' || b.textContent === '✖ Stop');
  if (cancel) cancel.click();
});

describe('the tool', () => {
  it('is "📝 Save Word", one-shot, in the page group', () => {
    const tool = registry.get(TOOL);
    expect(tool).toBeTruthy();
    expect(tool.label).toBe('Save Word');
    expect(tool.icon).toBe('📝');
    expect(tool.group).toBe('page');
    expect(tool.oneShot).toBe(true);
  });

  it('sits right after Save PDF, and moves no other tool', () => {
    const page = registry.list().filter((t) => t.group === 'page').map((t) => t.id);
    const pdf = page.indexOf('export-pdf');
    expect(pdf).toBeGreaterThan(-1);
    expect(page.slice(pdf, pdf + 3)).toEqual(['export-pdf', 'export-docx', 'print']);
  });
});

describe('the box it opens', () => {
  it('shows the paper choice and the tick box, with the tick box off', () => {
    open(makeEditor());
    expect(dialog()).toBeTruthy();
    expect(paperBtn('A4')).toBeTruthy();
    expect(paperBtn('Letter')).toBeTruthy();
    expect(tickBox()).toBeTruthy();
    expect(tickBox().checked).toBe(false);
    expect(dialog().textContent).toContain(TICK_TEXT);
  });

  it('says plainly what the file is, and offers Make and Cancel', () => {
    open(makeEditor());
    expect(dialog().textContent).toContain('A file a grown-up can open in Word, Google Docs or Pages.');
    expect(dialog().textContent).toContain('all the words are at the end, ready to change');
    expect(makeBtn()).toBeTruthy();
    expect(cancelBtn()).toBeTruthy();
    expect(cancelBtn().textContent).toBe('Cancel');
  });

  it('borrows the PDF box\'s own classes, so the two look alike', () => {
    open(makeEditor());
    for (const className of ['pdf-dialog-title', 'pdf-label', 'pdf-paper-row', 'pdf-action', 'pdf-close', 'pdf-status']) {
      expect(dialog().querySelector(`.${className}`), className).toBeTruthy();
    }
  });

  it('closes when the tool is pressed again', () => {
    const editor = makeEditor();
    open(editor);
    open(editor);
    expect(dialog()).toBeNull();
  });
});

describe('the paper choice', () => {
  it('is the PDF dialog\'s own remembered choice', () => {
    window.localStorage.setItem('comic-studio:paper', 'letter');
    open(makeEditor());
    expect(paperBtn('Letter').getAttribute('aria-pressed')).toBe('true');
    expect(paperBtn('A4').getAttribute('aria-pressed')).toBe('false');

    paperBtn('A4').click();
    expect(paperBtn('A4').getAttribute('aria-pressed')).toBe('true');
    expect(window.localStorage.getItem('comic-studio:paper')).toBe('a4');
  });

  it('is the same storage key the PDF dialog reads', () => {
    const pdf = readFileSync(join(process.cwd(), 'src/packages/pdf/index.js'), 'utf8');
    const docx = readFileSync(join(process.cwd(), 'src/packages/docx/index.js'), 'utf8');
    expect(pdf).toContain("const PAPER_KEY = 'comic-studio:paper';");
    expect(docx).toContain("const PAPER_KEY = 'comic-studio:paper';");
  });
});

describe('"Make the Word file"', () => {
  it('hands the writer the comic, the chosen paper and no overlay', async () => {
    const editor = makeEditor();
    open(editor);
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
    open(editor);
    tickBox().checked = true;
    makeBtn().click();
    await settle();

    expect(state.makeOverlay).toHaveBeenCalledTimes(1);
    expect(state.makeOverlay).toHaveBeenCalledWith(editor.comic);
    const [, options] = state.buildDocx.mock.calls[0];
    expect(options.overlay).toBe(overlay);
  });

  it('says which page is being made, as Save PDF does', async () => {
    state.buildDocx.mockImplementation(async (comic, { onProgress }) => {
      onProgress(0, 3);
      expect(statusText()).toBe('Making page 1 of 3…');
      onProgress(2, 3);
      expect(statusText()).toBe('Making page 3 of 3…');
      return new Blob(['zip'], { type: DOCX_TYPE });
    });
    open(makeEditor({ pages: 3 }));
    makeBtn().click();
    await settle();

    expect(state.buildDocx).toHaveBeenCalledTimes(1);
    expect(statusText()).toContain('Saved ✓ 3 pages are in your downloads.');
  });

  it('offers a .docx Blob under the comic\'s safe name', async () => {
    const file = new Blob(['zip'], { type: DOCX_TYPE });
    const editor = makeEditor({ title: 'JJ & Mikey!' });
    state.buildDocx.mockResolvedValue(file);
    open(editor);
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
    open(makeEditor());
    makeBtn().click();
    await settle();

    expect(statusText()).toBe('Sorry, the Word file did not work. Try again?');
    expect(dialog()).toBeTruthy();
  });

  it('says so when the comic has no pages, without asking the writer', async () => {
    const editor = makeEditor();
    // The editor needs a page to stand on; the comic itself can still be empty.
    editor.comic.pages.length = 0;
    open(editor);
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
    open(makeEditor());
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
    open(makeEditor());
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

describe('the writer stays out of the main chunk', () => {
  it('is imported inside the click, never at the top of the file', () => {
    const source = readFileSync(join(process.cwd(), 'src/packages/docx/index.js'), 'utf8');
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
});

describe('a 390 x 844 phone', () => {
  it('fits the box in the screen', () => {
    open(makeEditor());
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

  it('gives the tick box a row that wraps under itself, not under the tick', () => {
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
