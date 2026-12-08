// @vitest-environment jsdom
/**
 * The progress line over the REAL writer (src/packages/docx/writer.js), driven
 * through the real box.
 *
 * The other dialog test stands a mock writer in for the file, which is right
 * for what the box hands over but says nothing about what a child reads while
 * the pages are being drawn. Here the writer is the real one and only the page
 * renderer is a stub (jsdom has no canvas), so the numbers in "Making page 2 of
 * 3…" are the writer's own: page 1 is announced before page 1 is drawn, the
 * page never lags the picture by one, and the last line is the total.
 *
 * The file that comes out is a real .docx too, so this also proves the joined
 * path end to end: box -> writer -> download.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';

/** What the run saw, shared with the mocks below (vi.hoisted: see vitest). */
const seen = vi.hoisted(() => ({ status: [], offered: [] }));

// The one stub: a page picture, plus the progress line on screen at that moment.
vi.mock('../../src/packages/export/pages.js', () => ({
  renderPageBlob: async () => {
    const status = document.querySelector('dialog.pdf-dialog .pdf-status');
    seen.status.push(status ? status.textContent : '(the box was not open)');
    return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' });
  },
}));

// Downloading a Blob is the browser's business; what it was handed is this one's.
vi.mock('../../src/core/shareFile.js', async (importOriginal) => ({
  ...(await importOriginal()),
  offerFile: (blob, name) => {
    seen.offered.push({ blob, name });
    return null;
  },
}));

if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  // jsdom has no working <dialog>, like an old browser: stand in for it.
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
}

const { registry } = await import('../../src/core/registry.js');
const { Editor } = await import('../../src/core/editor.js');
const { createComic, createPage } = await import('../../src/format/comic.js');
await import('../../src/packages/pdf/index.js');
await import('../../src/packages/docx/index.js');

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Let every pending promise, timeout and microtask settle. */
async function settle(times = 40) {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** A button in the open box, by its exact words. */
function button(words) {
  return [...document.querySelectorAll('dialog.pdf-dialog button')].find((b) => b.textContent === words) || null;
}

const statusText = () => document.querySelector('dialog.pdf-dialog .pdf-status').textContent;

/** A comic of three empty pages. */
function makeEditor() {
  const comic = createComic('Three pages');
  comic.pages = Array.from({ length: 3 }, (_, i) => createPage('story', '1'));
  return new Editor({ comic });
}

beforeEach(() => {
  window.localStorage.clear();
  document.body.innerHTML = '';
  seen.status.length = 0;
  seen.offered.length = 0;
});

afterEach(() => {
  const cancel = button('Cancel') || button('✖ Stop');
  if (cancel) cancel.click();
});

describe('the progress line, over the real writer', () => {
  it('announces page 1 before page 1 is drawn, then 2 and 3, each in its turn', async () => {
    const editor = makeEditor();
    registry.get('export-pdf').activate(editor);
    button('📝 Save as Word').click();
    await settle();

    button('📝 Save Word').click();
    await settle();

    // One line per page, on screen while THAT page is being drawn: the writer
    // counts from one, exactly as Save PDF and the PNG export do.
    expect(seen.status).toEqual([
      'Making page 1 of 3…',
      'Making page 2 of 3…',
      'Making page 3 of 3…',
    ]);
    expect(statusText()).toContain('Saved ✓ 3 pages are in your downloads.');

    expect(seen.offered).toHaveLength(1);
    const [offered] = seen.offered;
    expect(offered.name).toBe('three-pages.docx');
    expect(offered.blob.type).toBe(DOCX_TYPE);
    // A real zip with a real document in it, made by the real writer.
    const files = unzipSync(new Uint8Array(await offered.blob.arrayBuffer()));
    expect(Object.keys(files)).toContain('word/document.xml');
    expect(Object.keys(files)).toContain('word/media/page003.png');
    expect(strFromU8(files['word/document.xml'])).toContain('media/page001.png');
  });
});
