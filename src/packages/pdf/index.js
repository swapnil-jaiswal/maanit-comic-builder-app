/**
 * PDF package (plan D1, milestone M4) and printing (plan B7).
 *
 * Two tools, both one-shot so they never stay pressed:
 *   "📄 Save PDF"  every page becomes one JPEG in one PDF file, A4 or Letter.
 *   "🖨️ Print"     every page is laid out in a hidden frame and sent to the
 *                  printer, one page per sheet.
 *
 * Both draw one page at a time and let the canvas go before the next one, so
 * a 15-page comic keeps a handful of small JPEGs, never 15 canvases (plan B7).
 * Neither tool edits the comic, so nothing here touches the undo stack.
 *
 * The PDF itself is written by ./writer.js, which is pure and unit tested.
 */
import * as fabric from 'fabric';
import { registry } from '../../core/registry.js';
import { ensureFonts } from '../../core/fonts.js';
import { buildDecorations, buildObject, renderContext } from '../../canvas/page.js';
import { safeName } from '../export/names.js';
import { buildPdf, PAPER } from './writer.js';

/** Export scale: 1.5 x the 1240 x 1754 page, so 1860 x 2631 pixels. */
const SCALE = 1.5;

/** JPEG quality for a page: small enough for the old laptop, sharp enough to read. */
const QUALITY = 0.85;

/** Where the chosen paper is remembered, between one PDF and the next. */
const PAPER_KEY = 'comic-studio:paper';

const STYLE_ID = 'pdf-style';

/** How long to wait for the printer box before tidying the hidden frame away. */
const PRINT_CLEANUP_MS = 60000;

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
.pdf-print-frame {
  position: fixed; right: 0; bottom: 0; width: 0; height: 0;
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

/** Tell the child what is happening, through the app's own message line. */
function say(text) {
  document.dispatchEvent(new CustomEvent('app-message', { detail: text }));
}

/** Hand a Blob to the browser as a download, then free its object URL. */
function download(blob, name) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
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
 * Draw one page off-screen as a JPEG Blob, then free the canvas.
 * This mirrors renderPagePng() in src/packages/export/pages.js, which only
 * makes PNGs; the drawing steps have to match it exactly, or a page would
 * look different in the PDF than it does in the editor.
 *
 * @param {object} comic
 * @param {object} page a page of that comic
 * @param {{ scale?: number, assets?: object | null, quality?: number }} [options]
 * @returns {Promise<Blob>}
 */
async function renderPageJpeg(comic, page, { scale = SCALE, assets = null, quality = QUALITY } = {}) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : SCALE;
  const canvasEl = document.createElement('canvas');
  const canvas = new fabric.StaticCanvas(canvasEl, {
    width: Math.round(comic.page.width * safeScale),
    height: Math.round(comic.page.height * safeScale),
    enableRetinaScaling: false,
    renderOnAddRemove: false,
  });
  try {
    canvas.setZoom(safeScale);
    const ctx = renderContext(comic, assets);
    await ensureFonts(page.objects.filter((o) => o.font).map((o) => o.font));
    canvas.add(...buildDecorations(comic, page, ctx));
    for (const object of page.objects) canvas.add(await buildObject(object, ctx));
    canvas.renderAll();
    const blob = await canvas.toBlob({ format: 'jpeg', quality });
    if (!blob) throw new Error('The picture came out empty.');
    return blob;
  } finally {
    // Free this page's canvas before the next page is drawn (plan B7).
    await canvas.dispose().catch(() => false);
    canvasEl.width = 0;
    canvasEl.height = 0;
  }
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
  dialog.setAttribute('aria-label', 'Save as PDF');

  const heading = el('h2', 'pdf-dialog-title', '📄 Save as PDF');
  const label = el('p', 'pdf-label', 'Paper size');
  const row = el('div', 'pdf-paper-row');
  const a4Btn = button('A4', 'pdf-paper');
  const letterBtn = button('Letter', 'pdf-paper');
  const makeBtn = button('📄 Make PDF', 'pdf-action');
  const closeBtn = button('Close', 'pdf-close');
  const status = el('p', 'pdf-status', '');
  status.setAttribute('aria-live', 'polite');
  row.append(a4Btn, letterBtn);
  dialog.append(heading, label, row, makeBtn, closeBtn, status);

  /** @type {'a4' | 'letter'} */
  let paper = readPaper();
  const showPaper = () => {
    a4Btn.setAttribute('aria-pressed', paper === 'a4' ? 'true' : 'false');
    letterBtn.setAttribute('aria-pressed', paper === 'letter' ? 'true' : 'false');
    a4Btn.setAttribute('aria-label', 'A4 paper, 210 by 297 millimetres');
    letterBtn.setAttribute('aria-label', 'Letter paper, 8.5 by 11 inches');
  };
  showPaper();

  /** @param {boolean} busy */
  const setBusy = (busy) => {
    a4Btn.disabled = busy;
    letterBtn.disabled = busy;
    makeBtn.disabled = busy;
    closeBtn.disabled = busy;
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

  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
    closeOpenDialog = null;
  };
  closeOpenDialog = close;
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (makeBtn.disabled) return; // don't walk away in the middle of a file
    close();
  });

  makeBtn.addEventListener('click', async () => {
    if (makeBtn.disabled) return;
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
      /** @type {{ bytes: Uint8Array }[]} */
      const pictures = [];
      for (let i = 0; i < total; i += 1) {
        show(`Making page ${i + 1} of ${total}…`);
        await breathe();
        const blob = await renderPageJpeg(comic, pages[i], { scale: SCALE, assets: editor.assets });
        pictures.push({ bytes: new Uint8Array(await blob.arrayBuffer()) });
        // `blob` is dropped here on purpose: one page in memory at a time.
      }
      show('Putting the pages together…');
      await breathe();
      const file = buildPdf(pictures, paper, comic.title);
      download(new Blob([file], { type: 'application/pdf' }), `${safeName(comic.title)}.pdf`);
      show(`Saved ✓ ${total} ${total === 1 ? 'page is' : 'pages are'} in your downloads.`);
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
    frame.src = 'about:blank';
    document.body.append(frame);
    await frameReady(frame);

    const win = frame.contentWindow;
    const doc = frame.contentDocument;
    if (!win || !doc || !doc.body) throw new Error('The print page did not open.');
    doc.title = comic.title || 'Comic';

    // Build the paper by hand: a doc written with DOM methods only.
    const style = doc.createElement('style');
    style.textContent = [
      '@page { margin: 10mm; }',
      'html, body { margin: 0; padding: 0; background: #ffffff; }',
      'img { display: block; width: 100%; height: auto;',
      '  page-break-after: always; break-after: page; }',
      'img:last-of-type { page-break-after: auto; break-after: auto; }',
    ].join('\n');
    (doc.head || doc.documentElement).append(style);

    /** @type {HTMLImageElement[]} */
    const images = [];
    for (let i = 0; i < total; i += 1) {
      say(`Making page ${i + 1} of ${total} for printing…`);
      await breathe();
      const blob = await renderPageJpeg(comic, pages[i], { scale: SCALE, assets: editor.assets });
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = doc.createElement('img');
      img.alt = `Page ${i + 1}`;
      img.src = url;
      doc.body.append(img);
      images.push(img);
    }

    say('Getting ready to print…');
    await Promise.all(
      images.map((img) => (typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve())),
    );

    win.addEventListener('afterprint', cleanUp);
    // Some browsers never send "afterprint" when the box is cancelled.
    fallback = setTimeout(cleanUp, PRINT_CLEANUP_MS);
    win.focus();
    win.print();
    say('The printer box should open.');
  } catch (e) {
    console.error(e);
    say('Sorry, printing did not work. Please try again.');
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

registry.register({
  id: 'print',
  label: 'Print',
  icon: '🖨️',
  group: 'page',
  order: 54,
  oneShot: true,
  activate: (editor) => printComic(editor),
});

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
