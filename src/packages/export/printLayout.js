/**
 * How a comic page is printed (piece 9; plan C8 and section 6).
 *
 * There are two Print buttons - the toolbar's 🖨️ Print (pdf/index.js, which
 * prints a hidden frame) and Read -> Print (export/index.js, which prints a
 * sheet of pictures). Before page shapes they each had their own idea of the
 * paper: the frame used no @page rule at all and the reader hard-coded "A4
 * portrait". Both now ask this file, so a Wide comic prints landscape whichever
 * button the child presses, and a Tall comic prints exactly as it always did.
 *
 * The paper is always A4 here. The PDF dialog is where A4 and Letter are
 * chosen, and it passes the paper to the PDF writer, which turns it sideways
 * itself (writer.js orientFor).
 */

import { PAGE_SIZES } from '../../format/shapes.js';

/** The paper every printed sheet uses, in the CSS @page rule. */
const PAPER = 'A4';

/**
 * How tall a picture may be on one sheet: A4's own side minus the 8 mm margin
 * at each end, so one page never spills onto a second sheet.
 */
const MAX_IMAGE_HEIGHT = Object.freeze({
  portrait: '281mm', // 297 mm tall, less 2 x 8 mm
  landscape: '194mm', // 210 mm tall, less 2 x 8 mm
});

/**
 * Read a page size given either as { width, height } or as a shape name
 * ("tall", "wide", "square"). Anything else means Tall, like shapeOf().
 * @param {{ width: number, height: number } | string | undefined | null} pageSize
 * @returns {{ width: number, height: number }}
 */
function sizeOf(pageSize) {
  if (typeof pageSize === 'string') return PAGE_SIZES[pageSize] || PAGE_SIZES.tall;
  if (pageSize && Number.isFinite(pageSize.width) && Number.isFinite(pageSize.height)) {
    return pageSize;
  }
  return PAGE_SIZES.tall;
}

/**
 * "landscape" or "portrait" for a page: a Wide page is wider than it is tall.
 * @param {{ width: number, height: number } | string | undefined | null} pageSize
 * @returns {'landscape' | 'portrait'}
 */
export function printOrientation(pageSize) {
  const size = sizeOf(pageSize);
  return size.width > size.height ? 'landscape' : 'portrait';
}

/**
 * The print stylesheet for a page shape: one comic page per sheet, nothing
 * else on the paper, and landscape paper for a Wide page.
 *
 * For a Tall page this is the same CSS the Read -> Print button used before
 * page shapes existed, character for character.
 *
 * @param {{ width: number, height: number } | string | undefined | null} pageSize
 * @returns {string} CSS for a <style> element
 */
export function printCss(pageSize) {
  const orientation = printOrientation(pageSize);
  return `
@page { size: ${PAPER} ${orientation}; margin: 8mm; }
@media print {
  body > *:not(.export-print-sheet) { display: none !important; }
  .export-print-sheet { display: block !important; }
  .export-print-sheet img {
    display: block;
    width: 100%;
    height: auto;
    max-height: ${MAX_IMAGE_HEIGHT[orientation]};
    margin: 0 auto;
    object-fit: contain;
    break-after: page;
    page-break-after: always;
  }
  .export-print-sheet img:last-of-type { break-after: auto; page-break-after: auto; }
}
`;
}

/**
 * How many page units wide to draw a page for printing: the page's own width,
 * so a Wide page is drawn at 1760 units and a Tall one at 1240 (it was the
 * hard-coded PRINT_WIDTH 1240 before page shapes).
 * @param {{ width: number, height: number } | string | undefined | null} pageSize
 * @returns {number} page units
 */
export function printImageWidth(pageSize) {
  return sizeOf(pageSize).width;
}

/** The margin the toolbar's 🖨️ Print has used since before page shapes. */
const FRAME_MARGIN = '10mm';

/**
 * The print stylesheet for the toolbar's 🖨️ Print frame, which prints a div of
 * its own (`.print-page`) per sheet rather than the read sheet of pictures.
 *
 * It is NOT printCss(): that one hides every child of <body> but
 * `.export-print-sheet`, so giving it to the frame hid every page and printed
 * blank sheets (review fix 1). Here nothing is hidden.
 *
 * A Tall page gets exactly the paper it had on main, `@page { margin: 10mm; }`
 * with no size at all; a Wide one asks for landscape A4 so the frame follows
 * the page shape like every other way out of the app (plan C8), and Square
 * stays portrait.
 * @param {{ width: number, height: number } | string | undefined | null} pageSize
 * @returns {string} CSS for a <style> element
 */
export function printFrameCss(pageSize) {
  if (printOrientation(pageSize) === 'landscape') {
    return `\n@page { size: ${PAPER} landscape; margin: ${FRAME_MARGIN}; }\n`;
  }
  return `\n@page { margin: ${FRAME_MARGIN}; }\n`;
}
