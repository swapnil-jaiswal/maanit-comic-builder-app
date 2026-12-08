/**
 * "📝 Save Word": the comic as one .docx file (Word export, piece docx-a).
 *
 * The file is one picture per comic page, then a page-numbered, editable words
 * script at the end. The pictures come from the same renderer as "Save PDF",
 * so bubbles, tails, lettering and fonts are exact in every app; the words are
 * plain text, so a typo can be corrected in Word without a picture editor.
 *
 * It is written by hand: the XML parts come from ./ooxml.js and the words from
 * ./script.js, and both are zipped with the fflate the app already has. No new
 * library and no network call. This module is not the package's entry point:
 * nothing imports it at the top of the app, so a page downloads it only when
 * the button is pressed.
 *
 * Pages are made one at a time and their bytes go straight into fflate's
 * streaming zip, so a 60-page comic never holds 60 canvases or 60 pictures:
 * one page is drawn, its bytes are added, and the next is drawn only after
 * that. What is held is the finished file itself, which fflate hands over in
 * chunks as they are ready (each chunk kept as its own Blob, so the zip's own
 * buffer is never the file's storage). The zip's dates are fixed, so the same
 * comic always makes the same bytes.
 */
import { Zip, ZipDeflate, ZipPassThrough, strToU8 } from 'fflate';
import { wordsOfComic, scriptLine } from './script.js';
import {
  DOCX_MIME, EMU_PER_TWIP, MARGIN_TWIPS, PAPER,
  appXml, contentTypesXml, coreXml, documentRelsXml, documentXml,
  paragraphXml, pictureParagraphXml, rootRelsXml, sectionPropertiesXml, stylesXml,
} from './ooxml.js';

/** How much of the text area a picture may fill, so no blank sheet follows it. */
export const FIT = 0.98;

/** The zip's date for every entry: 1980-01-01, and the same on every machine. */
const FIXED_TIME = new Date(1980, 0, 1, 0, 0, 0);

/** How hard the XML parts are deflated. */
const XML_LEVEL = 6;

/** The picture types a renderer may hand over, and the file name each gets. */
const EXTENSION = Object.freeze({ 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png' });

/**
 * A page's picture file name: word/media/page001.png and so on. The number is
 * padded to three places, so the files sort in page order in a zip browser.
 * @param {number} index the page's index, from 0
 * @param {string} extension "jpg" or "png"
 * @returns {string}
 */
export function mediaName(index, extension) {
  return `word/media/page${String(index + 1).padStart(3, '0')}.${extension}`;
}

/**
 * Where word/document.xml finds that picture: a relationship's target is
 * resolved from the word folder, so it leaves the "word/" part out.
 * @param {number} index
 * @param {string} extension
 * @returns {string}
 */
function mediaTarget(index, extension) {
  return mediaName(index, extension).slice('word/'.length);
}

/**
 * The page size a comic is drawn on, in page units.
 * @param {{ page?: { width: number, height: number } } | null | undefined} comic
 * @returns {{ width: number, height: number }}
 */
function pageUnitsOf(comic) {
  const page = comic && comic.page;
  if (page && Number(page.width) > 0 && Number(page.height) > 0) {
    return { width: Number(page.width), height: Number(page.height) };
  }
  // A comic without a size is a Tall one, as everywhere else in the app.
  return { width: 1240, height: 1754 };
}

/**
 * The paper, the section's size, and where one picture goes on it.
 *
 * A Wide page turns the paper sideways: its sheet is landscape A4 or Letter,
 * and the picture is fitted inside that. Tall and Square keep portrait paper,
 * so a Square page sits centred with white above and below it, as on screen.
 *
 * The picture keeps its shape and takes at most FIT of the text area in both
 * directions. The 2% left over is what keeps a page break from making an empty
 * sheet: there is room for the paragraph mark of the picture's own line.
 *
 * @param {{ page?: { width: number, height: number }, pages?: object[] }} comic
 * @param {string} [paper] "a4" (the default) or "letter"
 * @returns {{
 *   paper: string, landscape: boolean, pageWidth: number, pageHeight: number,
 *   textWidth: number, textHeight: number, pageUnits: { width: number, height: number },
 *   cx: number, cy: number, left: number, top: number,
 * }} sizes in twips, except cx, cy, left and top, which are EMU for the drawing
 */
export function planLayout(comic, paper = 'a4') {
  const units = pageUnitsOf(comic);
  const chosen = String(paper || 'a4').toLowerCase() === 'letter' ? 'letter' : 'a4';
  const size = PAPER[chosen];
  const landscape = units.width > units.height;
  const pageWidth = landscape ? size.h : size.w;
  const pageHeight = landscape ? size.w : size.h;
  const textWidth = pageWidth - MARGIN_TWIPS * 2;
  const textHeight = pageHeight - MARGIN_TWIPS * 2;
  // Page units to twips, the same scale on both axes, or the picture's shape
  // would change.
  const scale = Math.min((textWidth * FIT) / units.width, (textHeight * FIT) / units.height);
  const cx = Math.floor(units.width * scale * EMU_PER_TWIP);
  const cy = Math.floor(units.height * scale * EMU_PER_TWIP);
  // The picture is centred across the text area and sits at its top: the
  // paragraph starts the sheet (every picture but the first carries
  // pageBreakBefore) and the paragraph's own spacing is set to nothing, so the
  // picture's top-left corner is known right here. The overlay hook is handed
  // it, instead of working the paper out again from the picture's size.
  const pictureWidth = cx / EMU_PER_TWIP;
  return {
    paper: chosen,
    landscape,
    pageWidth,
    pageHeight,
    textWidth,
    textHeight,
    pageUnits: units,
    cx,
    cy,
    left: Math.round((MARGIN_TWIPS + (textWidth - pictureWidth) / 2) * EMU_PER_TWIP),
    top: Math.round(MARGIN_TWIPS * EMU_PER_TWIP),
  };
}

/**
 * Why a job stopped, named the way the browser names it, so a caller can tell
 * "the child pressed Stop" from "something went wrong".
 * @returns {Error}
 */
function abortError() {
  if (typeof DOMException === 'function') return new DOMException('The Word file was stopped.', 'AbortError');
  const error = new Error('The Word file was stopped.');
  error.name = 'AbortError';
  return error;
}

/**
 * Stop the job when the child has asked to, before the next page is drawn.
 * @param {AbortSignal | null | undefined} signal
 */
function stopIfAsked(signal) {
  if (signal && signal.aborted) throw abortError();
}

/**
 * A Blob's bytes. `arrayBuffer()` is the quick way and every browser here has
 * it; the FileReader path is only for an older hand-made Blob.
 * @param {Blob} blob
 * @returns {Promise<Uint8Array>}
 */
async function bytesOf(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(/** @type {ArrayBuffer} */ (reader.result)));
    reader.onerror = () => reject(new Error('That page could not be read.'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Build the .docx file for a comic.
 *
 * @param {{ title?: string, page?: { width: number, height: number }, pages?: object[] }} comic
 * @param {{
 *   renderPage: (pageIndex: number) => Promise<Blob> | Blob,
 *   paper?: string,
 *   onProgress?: (pageNumber: number, total: number) => void,
 *   signal?: AbortSignal,
 *   overlay?: ((pageIndex: number, pageBox: {
 *     cx: number, cy: number, pageWidth: number, pageHeight: number,
 *     paper: string, left: number, top: number,
 *   }) => ({ xml?: string, rels?: { id: string, type?: string, target: string }[] } | null | undefined)) | null,
 * }} options
 *   `renderPage` returns a Blob (image/jpeg or image/png) of one whole page.
 *   It is injected, so this file never touches a canvas: the UI piece passes
 *   the PDF renderer in.
 *
 *   `onProgress` is called before each page is drawn, with that page's own
 *   1-based number, so the caller can say "Making page 3 of 12…" while page 3
 *   is on its way.
 *
 *   `overlay`, when it is a function, is asked once per page for extra
 *   run-level XML to put in that page's paragraph, plus any relationships that
 *   XML needs. Its ids must not be rId1 or a picture's own id. With no overlay
 *   the file is byte for byte the same.
 * @returns {Promise<Blob>}
 * @throws {Error} an AbortError when `signal` is aborted before the next page
 */
export async function buildDocx(comic, options = {}) {
  const {
    renderPage, paper = 'a4', onProgress, signal, overlay = null,
  } = options;
  const pages = comic && Array.isArray(comic.pages) ? comic.pages : [];
  if (pages.length === 0) throw new Error('A Word file needs at least one page.');
  if (typeof renderPage !== 'function') throw new Error('A Word file needs a way to draw each page.');
  stopIfAsked(signal);

  const total = pages.length;
  const layout = planLayout(comic, paper);
  const words = wordsOfComic(comic);

  /** @type {Blob[]} */
  const parts = [];
  /** @type {null | (() => void)} */
  let onZipped = null;
  const zipped = new Promise((resolve) => {
    onZipped = resolve;
  });
  /** @type {Error | null} */
  let zipError = null;
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      zipError = zipError || error;
      if (onZipped) onZipped();
      return;
    }
    // A Blob of its own: fflate hands a chunk over once and may write over its
    // buffer, so the file's bytes are copied out of it before they are kept.
    if (chunk && chunk.length) parts.push(new Blob([chunk]));
    if (final && onZipped) onZipped();
  });

  /** @param {string} name @param {string} text */
  const addText = (name, text) => {
    const file = new ZipDeflate(name, { level: XML_LEVEL });
    // fflate's streaming classes ignore the mtime option, so it is set here:
    // every entry is dated 1980-01-01, and the same comic makes the same bytes.
    file.mtime = FIXED_TIME;
    zip.add(file);
    file.push(strToU8(text), true);
  };
  /** @param {string} name @param {Uint8Array} bytes */
  const addPicture = (name, bytes) => {
    const file = new ZipPassThrough(name);
    file.mtime = FIXED_TIME;
    zip.add(file);
    file.push(bytes, true);
  };

  /**
   * Draw one page and let the picture go as soon as its bytes are held.
   * @param {number} index
   * @returns {Promise<{ bytes: Uint8Array, extension: string }>}
   */
  const draw = async (index) => {
    stopIfAsked(signal);
    const blob = await renderPage(index);
    stopIfAsked(signal);
    const bytes = await bytesOf(blob);
    if (!bytes.length) throw new Error(`Page ${index + 1} came out empty.`);
    const type = String(blob && blob.type ? blob.type : '').toLowerCase();
    return { bytes, extension: EXTENSION[type] || 'jpg' };
  };

  try {
    // The parts that never depend on a picture go first.
    addText('[Content_Types].xml', contentTypesXml());
    addText('_rels/.rels', rootRelsXml());
    addText('docProps/core.xml', coreXml({ title: comic.title }));
    addText('docProps/app.xml', appXml());
    addText('word/styles.xml', stylesXml());

    // The first page names the picture type for the whole file (one renderer,
    // one format), which is what lets document.xml be written before the rest
    // of the pictures are drawn. The progress line is told before the first
    // page starts, so “Making page 1 of 3…” is on screen while page 1 is
    // being drawn, exactly as Save PDF and the PNG export say it.
    if (onProgress) onProgress(1, total);
    const first = await draw(0);
    const extension = first.extension;

    /** The styles sheet, one relationship per page, then any an overlay asks for. */
    const relationships = [{ id: 'rId1', type: 'styles', target: 'styles.xml' }];
    /** @type {string[]} */
    const blocks = [];

    for (let i = 0; i < total; i += 1) {
      const relId = `rId${i + 2}`;
      relationships.push({ id: relId, type: 'image', target: mediaTarget(i, extension) });
      let extraXml = '';
      if (typeof overlay === 'function') {
        const extra = overlay(i, {
          cx: layout.cx,
          cy: layout.cy,
          pageWidth: layout.pageUnits.width,
          pageHeight: layout.pageUnits.height,
          // Where the picture is, and on which paper: the overlay reads the
          // sheet from here instead of guessing A4 from the picture's size.
          paper: layout.paper,
          left: layout.left,
          top: layout.top,
        });
        if (extra) {
          extraXml = typeof extra === 'string' ? extra : (extra.xml || '');
          for (const rel of Array.isArray(extra.rels) ? extra.rels : []) {
            if (!rel || typeof rel.id !== 'string' || !rel.id) {
              throw new Error('An overlay relationship needs an id.');
            }
            if (relationships.some((known) => known.id === rel.id)) {
              throw new Error(`The overlay relationship "${rel.id}" is already used by the document.`);
            }
            relationships.push({ id: rel.id, type: rel.type || 'image', target: rel.target });
          }
        }
      }
      // Each picture after the first starts its own sheet: that is the page
      // break a picture leaves behind it, and the last one ends the run.
      blocks.push(pictureParagraphXml({
        relId,
        docPrId: i + 1,
        name: mediaName(i, extension),
        description: `Page ${i + 1}`,
        cx: layout.cx,
        cy: layout.cy,
        extraXml,
        pageBreakBefore: i > 0,
      }));
    }

    // The words script, at the end, on its own sheet, so the comic reads from
    // cover to cover and then the script starts.
    blocks.push(paragraphXml({ text: 'Words', style: 'Heading1', keepNext: true, pageBreakBefore: true }));
    for (const page of words) {
      if (page.lines.length === 0) continue;
      blocks.push(paragraphXml({ text: `Page ${page.pageNumber}`, style: 'Heading2', keepNext: true }));
      for (const line of page.lines) blocks.push(paragraphXml({ text: scriptLine(line) }));
    }

    addText('word/document.xml', documentXml(blocks, sectionPropertiesXml({
      paper: layout.paper,
      landscape: layout.landscape,
    })));
    addText('word/_rels/document.xml.rels', documentRelsXml(relationships));

    addPicture(mediaName(0, extension), first.bytes);

    for (let i = 1; i < total; i += 1) {
      // Told before the page is drawn, with the page's own 1-based number.
      if (onProgress) onProgress(i + 1, total);
      const picture = await draw(i);
      if (picture.extension !== extension) {
        throw new Error('Every page must be drawn as the same kind of picture (JPEG or PNG).');
      }
      addPicture(mediaName(i, extension), picture.bytes);
    }

    stopIfAsked(signal);
    zip.end();
    await zipped;
    if (zipError) throw zipError;
    return new Blob(parts, { type: DOCX_MIME });
  } catch (error) {
    // Stop the compression workers too, so a stopped job leaves nothing behind.
    try {
      if (typeof zip.terminate === 'function') zip.terminate();
    } catch {
      // Already finished: nothing left to stop.
    }
    throw error;
  }
}
