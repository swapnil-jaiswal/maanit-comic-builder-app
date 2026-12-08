/**
 * PDF package (plan D1, milestone M4) and printing (plan B7).
 *
 * Two tools, both one-shot so they never stay pressed:
 *   "📄 Save PDF"  every page becomes one JPEG in one PDF file, A4 or Letter.
 *   "🖨️ Print"     every page is laid out in a hidden frame and sent to the
 *                  printer, one page per sheet.
 *
 * The PDF box also carries one line offering the same comic as a .docx
 * ("Want a Word file instead?"). That door is the Word package's
 * (../docx/box.js): it is fetched when the button is pressed, and it is not
 * named index.js, so the packages the app loads at startup (src/main.js's
 * import.meta.glob) never pick it up — neither the PDF box nor the app's first
 * load carries a .docx writer. The rail keeps exactly the tools it had.
 *
 * Both draw one page at a time and let the canvas go before the next one, so
 * a 15-page comic keeps a handful of small JPEGs, never 15 canvases (plan B7).
 * Neither tool edits the comic, so nothing here touches the undo stack.
 *
 * The PDF itself is written by ./writer.js, which is pure and unit tested.
 */
import { registry } from '../../core/registry.js';
import { renderPageBlob } from '../export/pages.js';
import { safeName } from '../export/names.js';
import { printFrameCss } from '../export/printLayout.js';
import { buildPdfBlob, PAPER } from './writer.js';
import { offerFile, isPhoneView } from '../../core/shareFile.js';
import { focusSaveTile } from '../../core/focusSaveTile.js';

/** Export scale: 1.5 x the page's own size, so a Tall page is 1860 x 2631 pixels. */
const SCALE = 1.5;

/** Printing draws at the page's own size: the picture is scaled by the paper. */
const PRINT_SCALE = 1;

/** JPEG quality for a page: small enough for the old laptop, sharp enough to read. */
const QUALITY = 0.85;

/** Where the chosen paper is remembered, between one PDF and the next. */
const PAPER_KEY = 'comic-studio:paper';

const STYLE_ID = 'pdf-style';

/** How long to wait for the printer box before tidying the hidden frame away. */
const PRINT_CLEANUP_MS = 120000;

/**
 * The line under the PDF's own buttons that offers the other kind of file. The
 * Word box is a package of its own (../docx/box.js) and is fetched only when
 * this line's button is pressed, so a child who wants a PDF never downloads the
 * .docx writer.
 */
const WORD_INSTEAD_OF_PDF = 'Want a Word file instead?';

const CSS = `
.pdf-dialog {
  border: 3px solid #2f2a3f; border-radius: 18px; padding: 20px 22px 22px;
  background: #fffdf4; color: #2f2a3f; width: min(420px, 92vw);
  font: 18px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.pdf-dialog::backdrop { background: rgba(10, 8, 18, 0.7); }
.pdf-dialog-title { margin: 0 0 14px; font-size: 24px; }
.pdf-label { margin: 0 0 8px; font-size: 18px; color: #5a5470; }
.pdf-paper-row { display: flex; gap: 10px; margin: 0 0 14px; }
.pdf-paper, .pdf-action, .pdf-close {
  font: inherit; font-size: 18px; cursor: pointer;
  border: 3px solid #2f2a3f; border-radius: 14px; color: #2f2a3f;
  min-height: 44px; padding: 10px 16px;
}
.pdf-paper { flex: 1 1 0; background: #fff3b0; }
.pdf-paper[aria-pressed="true"] { background: #ffd43b; box-shadow: inset 0 0 0 3px #2f2a3f; font-weight: 700; }
.pdf-paper:hover { background: #ffe066; }
.pdf-action { display: block; width: 100%; background: #ffe066; font-size: 20px; }
.pdf-action:hover { background: #ffd43b; }
.pdf-close { display: block; width: 100%; margin-top: 8px; background: #fffdf4; }
.pdf-close:hover { background: #f1ecdd; }
.pdf-paper:disabled, .pdf-action:disabled, .pdf-close:disabled { opacity: 0.5; cursor: progress; }
.pdf-status { min-height: 1.4em; margin: 10px 0 0; font-size: 17px; }
.pdf-status[data-kind="error"] { color: #b3261e; font-weight: 700; }
/* The one line between the PDF's own buttons and the Word door: the box's own
   ink, and no colour, shadow or second border of its own. */
.pdf-divider { border: 0; border-top: 2px solid #2f2a3f; margin: 16px 0 12px; }
.pdf-print-frame {
  /* Off-screen but with a real size, so the browser lays the pictures out
     and loads them. */
  position: fixed; left: -10000px; top: 0; width: 800px; height: 1100px;
  border: 0; opacity: 0; pointer-events: none;
}
`;

/** Create a small element with an optional class and text. @returns {HTMLElement} */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @returns {HTMLButtonElement} */
function button(label, className) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  return b;
}

/** Put the package's stylesheet in the page once. */
function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

/** Let the browser paint, so "Making page 3 of 15…" is readable. */
function breathe() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Tell the child what is happening, through the app's own message line.
 *
 * A progress line ("Making page 3 of 15…") goes by itself. A real failure is
 * sticky, so it waits for ✖ instead of hiding after six seconds (review 20).
 * @param {string} text
 * @param {{ sticky?: boolean }} [options]
 */
function say(text, { sticky = false } = {}) {
  document.dispatchEvent(new CustomEvent('app-message', {
    detail: sticky ? { message: text, sticky: true } : text,
  }));
}

/** The remembered paper size, or A4. Storage errors are ignored. */
function readPaper() {
  try {
    const saved = window.localStorage.getItem(PAPER_KEY);
    if (saved === 'a4' || saved === 'letter') return saved;
  } catch {
    // Private mode with storage turned off: A4 is fine.
  }
  return 'a4';
}

/** @param {'a4' | 'letter'} paper */
function savePaper(paper) {
  try {
    window.localStorage.setItem(PAPER_KEY, paper);
  } catch {
    // Not being able to remember the choice is not worth a message.
  }
}

/**
 * Draw one page as a JPEG, through the same code as every other export.
 * @param {object} comic @param {object} page
 * @param {{ scale?: number, assets?: object | null, quality?: number }} [options]
 */
function renderPageJpeg(comic, page, { scale = SCALE, assets = null, quality = QUALITY } = {}) {
  return renderPageBlob(comic, page, { scale, assets, format: 'jpeg', quality });
}

/**
 * Wait until the hidden frame has its about:blank document.
 * @param {HTMLIFrameElement} frame
 * @returns {Promise<void>}
 */
function frameReady(frame) {
  return new Promise((resolve) => {
    const doc = frame.contentDocument;
    if (doc && doc.readyState === 'complete') {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    frame.addEventListener('load', finish, { once: true });
    // Never hang the printer button on a frame that refuses to load.
    setTimeout(finish, 1500);
  });
}

/**
 * Wait until one picture in the print page has really loaded, so the printer
 * never sees a half-empty sheet. A picture that fails must not stop the job.
 * @param {HTMLImageElement} img
 * @returns {Promise<void>}
 */
function imageReady(img) {
  return new Promise((resolve) => {
    if (img.complete) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    img.addEventListener('load', finish, { once: true });
    img.addEventListener('error', finish, { once: true });
    setTimeout(finish, 5000);
  });
}

// ---------------------------------------------------------------------------
// "📄 Save PDF": a small dialog with A4 or Letter, then one download.
// ---------------------------------------------------------------------------

/** @type {null | (() => void)} */
let closeOpenDialog = null;

/**
 * Open the paper-and-download dialog. Clicking the tool again closes it.
 * @param {import('../../core/editor.js').Editor} editor
 */
function openPdfDialog(editor) {
  ensureStyle();
  if (closeOpenDialog) {
    closeOpenDialog();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'pdf-dialog';
  // The box is one door into two files, so it says both: "Save as PDF" alone
  // would hide the Word line from a screen reader that reads the name first.
  dialog.setAttribute('aria-label', 'Save as PDF or Word');

  const heading = el('h2', 'pdf-dialog-title', '📄 Save as PDF');
  const label = el('p', 'pdf-label', 'Paper size');
  const row = el('div', 'pdf-paper-row');
  const a4Btn = button('A4', 'pdf-paper');
  const letterBtn = button('Letter', 'pdf-paper');
  const makeBtn = button('📄 Make PDF', 'pdf-action');
  const closeBtn = button('Close', 'pdf-close');
  // The Word file is the same comic in the other format: one line under the
  // PDF's own buttons, then one button. Nothing heavy is loaded for it until
  // the button is pressed, and the rail carries no Word tile of its own.
  const divider = el('hr', 'pdf-divider');
  const otherWords = el('p', 'pdf-label', WORD_INSTEAD_OF_PDF);
  const wordBtn = button('📝 Save as Word', 'pdf-close');
  const status = el('p', 'pdf-status', '');
  status.setAttribute('aria-live', 'polite');
  row.append(a4Btn, letterBtn);
  // The status line comes before the Word door's divider, right under
  // "📄 Make PDF": "Making page 3 of 15…" and "Saved ✓" belong to the button
  // that was pressed, not to the line offering a different file.
  dialog.append(heading, label, row, makeBtn, status, closeBtn, divider, otherWords, wordBtn);

  /** @type {'a4' | 'letter'} */
  let paper = readPaper();
  /** Set when the dialog is closed: the loop then stops between two pages. */
  let cancelled = false;
  const showPaper = () => {
    a4Btn.setAttribute('aria-pressed', paper === 'a4' ? 'true' : 'false');
    letterBtn.setAttribute('aria-pressed', paper === 'letter' ? 'true' : 'false');
    a4Btn.setAttribute('aria-label', 'A4 paper, 210 by 297 millimetres');
    letterBtn.setAttribute('aria-label', 'Letter paper, 8.5 by 11 inches');
  };
  showPaper();

  /**
   * Shut every control in the box, or open them again.
   * @param {boolean} busy
   * @param {boolean} [stopping] true while a file is being made, so that Close
   *   says what it does ("✖ Stop"). While the Word box is only being fetched
   *   nothing is running, so Close keeps its own label.
   */
  const setBusy = (busy, stopping = busy) => {
    a4Btn.disabled = busy;
    letterBtn.disabled = busy;
    makeBtn.disabled = busy;
    // The other door stays shut while this one is making a file: closing the
    // box mid-build would be a stop, and Stop has its own button.
    wordBtn.disabled = busy;
    // "Close" stays usable: closing stops the job after the page it is on, so
    // on a phone it says what it does while the pages are being drawn.
    closeBtn.textContent = stopping ? '✖ Stop' : 'Close';
  };
  /** @param {string} text @param {string} [kind] */
  const show = (text, kind = '') => {
    status.textContent = text;
    status.dataset.kind = kind;
  };

  /** @param {'a4' | 'letter'} next */
  const choose = (next) => {
    paper = next;
    savePaper(paper);
    showPaper();
  };
  a4Btn.addEventListener('click', () => choose('a4'));
  letterBtn.addEventListener('click', () => choose('letter'));

  /**
   * Shut the box.
   * @param {{ handOver?: boolean }} [options] `handOver` when another box (the
   *   Word one) opens in its place and takes the focus itself.
   */
  const close = ({ handOver = false } = {}) => {
    cancelled = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    closeOpenDialog = null;
    // The box came from the rail's Save PDF tile (or the phone's Add button):
    // the focus goes back there rather than to the top of the page, unless the
    // Word box is opening and will put it on its own first button.
    if (!handOver) focusSaveTile();
  };
  closeOpenDialog = close;
  // An arrow, not `close` itself: close() reads its first argument as options,
  // and a listener passed straight in would hand it the click event.
  closeBtn.addEventListener('click', () => close());
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    close();
  });

  // "📝 Save as Word": the same comic, the other kind of file. The Word box is
  // another package, fetched here and never at the top of this file, and the
  // PDF box is closed first so only one dialog is ever open.
  //
  // Everything in this box is shut BEFORE the fetch, not after it: while the
  // Word box is on its way, Make PDF must not start (it would draw the same
  // pages twice), and the door must not be pressed a second time. The door's
  // own press opened this box, and the fetch that follows may take a while on a
  // slow phone, so Close stays usable, and says "Close": nothing is running.
  wordBtn.addEventListener('click', async () => {
    if (wordBtn.disabled) return;
    setBusy(true, false);
    /** @type {((editor: object) => void) | null} */
    let openWordDialog;
    try {
      ({ openWordDialog } = await import('../docx/box.js'));
    } catch (e) {
      // The Word box never arrived (a dropped connection, a stale file): the
      // box is still here, so it says so in its own line and stays open.
      console.error(e);
      if (cancelled || !dialog.isConnected) return;
      setBusy(false);
      show('Sorry, the Word box did not open. Try again?', 'error');
      return;
    }
    // The child closed this box (or asked the rail for a fresh one) while the
    // Word box was still coming: then nothing opens behind their back.
    if (cancelled || !dialog.isConnected) return;
    // The Word box opens in its place and takes the focus on its own first
    // button, so this close does not put it back on the rail's tile.
    close({ handOver: true });
    try {
      openWordDialog(editor);
    } catch (e) {
      // The file arrived but the box could not be built: this box is already
      // gone, so the child is told on the app's own message line instead of a
      // dialog that has no line of its own left to show it on.
      console.error(e);
      // Sticky: the box that could have shown it has gone, so the line stays
      // until the child presses ✖ rather than fading over an empty page.
      say('The Word box could not open. Please try again.', { sticky: true });
      // Nothing opened in its place, so the keyboard goes back where it came
      // from: the tile that opened the PDF box (or the phone's Add button).
      focusSaveTile();
    }
  });

  makeBtn.addEventListener('click', async () => {
    if (makeBtn.disabled) return;
    cancelled = false;
    setBusy(true);
    try {
      // Read the comic every time: it is never kept as a copy.
      const comic = editor.comic;
      const pages = comic.pages;
      const total = pages.length;
      if (!total) {
        show('This comic has no pages yet.', 'error');
        return;
      }
      /** @type {{ bytes: Uint8Array }[] | null} */
      let pictures = [];
      for (let i = 0; i < total; i += 1) {
        // Close was pressed: stop here, with nothing downloaded.
        if (cancelled) return;
        show(`Making page ${i + 1} of ${total}…`);
        await breathe();
        if (cancelled) return;
        const blob = await renderPageJpeg(comic, pages[i], { scale: SCALE, assets: editor.assets });
        pictures.push({ bytes: new Uint8Array(await blob.arrayBuffer()) });
        // `blob` is dropped here on purpose: one page in memory at a time.
      }
      if (cancelled) return;
      show('Putting the pages together…');
      await breathe();
      const file = buildPdfBlob(pictures, paper, comic.title);
      // The Blob holds the same bytes: let the pictures go before the file
      // leaves, so a phone never keeps both.
      pictures = null;
      // A phone gets a fresh "Share or save" tap; everywhere else the PDF is
      // downloaded at once, exactly as before.
      const offer = offerFile(file, `${safeName(comic.title)}.pdf`, {
        title: comic.title,
        say: show,
      });
      show(offer
        ? 'Your PDF is ready. Tap “Share or save”.'
        : `Saved ✓ ${total} ${total === 1 ? 'page is' : 'pages are'} in your downloads.`);
    } catch (e) {
      console.error(e);
      show('Sorry, the PDF did not work. Try again?', 'error');
    } finally {
      setBusy(false);
    }
  });

  document.body.append(dialog);
  dialog.showModal();
  makeBtn.focus();
}

// ---------------------------------------------------------------------------
// "🖨️ Print": every page in a hidden frame, one sheet each.
// ---------------------------------------------------------------------------

/** Only one print job at a time. */
let printing = false;

/**
 * Render every page and send it to the printer.
 * @param {import('../../core/editor.js').Editor} editor
 */
async function printComic(editor) {
  if (printing) return;
  ensureStyle();
  printing = true;

  /** @type {string[]} */
  const urls = [];
  /** @type {HTMLIFrameElement | null} */
  let frame = null;
  let fallback = 0;
  let cleaned = false;

  /** Take the frame away and free every object URL, once. */
  const cleanUp = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(fallback);
    if (frame) {
      frame.remove();
      frame = null;
    }
    for (const url of urls) URL.revokeObjectURL(url);
    urls.length = 0;
    printing = false;
  };

  try {
    const comic = editor.comic;
    const pages = comic.pages;
    const total = pages.length;
    if (!total) {
      say('This comic has no pages to print yet.');
      cleanUp();
      return;
    }

    frame = document.createElement('iframe');
    frame.className = 'pdf-print-frame';
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('tabindex', '-1');
    // No src: the frame keeps its first empty document, so nothing can
    // replace it (and the pictures in it) half-way through.
    document.body.append(frame);
    await frameReady(frame);

    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc || !doc.body) throw new Error('The print page did not open.');
    doc.title = comic.title || 'Comic';

    // Build the paper by hand: a doc written with DOM methods only. One block
    // per comic page, exactly one sheet high, centred, and never split across
    // two sheets (plan B7: Letter and A4 alike). The paper comes from
    // printFrameCss (plan C8), so a Wide comic prints landscape here as well
    // as from Read -> Print; it is not printCss, whose print rule hides every
    // child of <body> but the read sheet and so printed blank sheets here
    // (review fix 1).
    const style = doc.createElement('style');
    style.textContent = [
      printFrameCss(comic.page),
      'html, body { margin: 0; padding: 0; background: #ffffff; }',
      '.print-page {',
      '  height: 100vh;',
      '  display: flex; align-items: center; justify-content: center;',
      '  break-inside: avoid; page-break-inside: avoid;',
      '}',
      '.print-page img {',
      '  max-width: 100%; max-height: 100%;',
      '  width: auto; height: auto; display: block;',
      '}',
    ].join('\n');
    (doc.head || doc.documentElement).append(style);

    for (let i = 0; i < total; i += 1) {
      say(`Making page ${i + 1} of ${total} for printing…`);
      await breathe();
      const blob = await renderPageJpeg(comic, pages[i], { scale: PRINT_SCALE, assets: editor.assets });
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const block = doc.createElement('div');
      block.className = 'print-page';
      const img = doc.createElement('img');
      img.alt = `Page ${i + 1}`;
      block.append(img);
      doc.body.append(block);
      img.src = url;
      // Wait for this picture, one at a time: no decode() on every page.
      await imageReady(img);
    }

    say('Getting ready to print…');
    await breathe();

    win.addEventListener('afterprint', cleanUp);
    win.focus();
    win.print();
    // The fallback starts only once print() has returned: some browsers keep
    // the call open until the printer box is closed.
    if (!cleaned) fallback = setTimeout(cleanUp, PRINT_CLEANUP_MS);
    say('The printer box should open.');
  } catch (e) {
    console.error(e);
    say('Sorry, printing did not work. Please try again.', { sticky: true });
    cleanUp();
  }
}

// ---------------------------------------------------------------------------
// Tools and setup
// ---------------------------------------------------------------------------

registry.register({
  id: 'export-pdf',
  label: 'Save PDF',
  icon: '📄',
  group: 'page',
  order: 52,
  oneShot: true,
  activate: (editor) => openPdfDialog(editor),
});

// A phone has no printer to send a comic to, and printing a whole comic from
// one would only fill its storage: the tool is not there at all on a phone, in
// the rail, the Add grid and the More menu alike. A tablet has room and keeps
// it, like the laptop.
if (!isPhoneView()) {
  registry.register({
    id: 'print',
    label: 'Print',
    icon: '🖨️',
    group: 'page',
    order: 54,
    oneShot: true,
    activate: (editor) => printComic(editor),
  });
}

/**
 * The app calls this once, after the editor exists (src/core/packages.js).
 * It returns a function that takes the dialog and the stylesheet away again.
 * @returns {() => void}
 */
export function setup() {
  ensureStyle();
  return function cleanUpPdf() {
    if (closeOpenDialog) closeOpenDialog();
    printing = false;
    const style = document.getElementById(STYLE_ID);
    if (style) style.remove();
  };
}

/** Paper sizes, so a test or another package can show them without a DOM. */
export { PAPER };
