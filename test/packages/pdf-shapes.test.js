/**
 * PDF and Print follow the page's shape (piece 9; plan C8 and section 6).
 *
 * Two promises are checked here:
 *   - a Wide page is printed and saved landscape, so a 1760 x 990 comic fills
 *     the paper instead of sitting in the middle of a tall sheet;
 *   - Tall keeps exactly the paper and CSS it had before shapes existed, and a
 *     Square page stays portrait (its paper is taller than it is wide).
 *
 * Node environment: no DOM. The pictures are hand-made JPEG headers, as in
 * pdf-writer.test.js.
 */
import { describe, it, expect } from 'vitest';
import { PAPER, orientFor, buildPdf } from '../../src/packages/pdf/writer.js';
import {
  printCss, printFrameCss, printImageWidth,
} from '../../src/packages/export/printLayout.js';
import { PAGE_SIZES } from '../../src/format/shapes.js';

/**
 * The A4 portrait CSS the Read -> Print button had before page shapes
 * (src/packages/export/index.js, PRINT_CSS). Tall must keep it byte for byte.
 */
const OLD_A4_PORTRAIT_CSS = `
@page { size: A4 portrait; margin: 8mm; }
@media print {
  body > *:not(.export-print-sheet) { display: none !important; }
  .export-print-sheet { display: block !important; }
  .export-print-sheet img {
    display: block;
    width: 100%;
    height: auto;
    max-height: 281mm;
    margin: 0 auto;
    object-fit: contain;
    break-after: page;
    page-break-after: always;
  }
  .export-print-sheet img:last-of-type { break-after: auto; page-break-after: auto; }
}
`;

/**
 * A tiny, valid JPEG: SOI, the frame header and EOI.
 * @param {number} width @param {number} height
 * @returns {Uint8Array}
 */
function jpegHeader(width, height) {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0
    0x00, 0x11, // segment length 17
    0x08, // 8 bits per sample
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, // three components
    0x01, 0x11, 0x00,
    0x02, 0x11, 0x01,
    0x03, 0x11, 0x01,
    0xff, 0xd9, // EOI
  ]);
}

/** Decode bytes as one character per byte, so the PDF can be searched. */
function asText(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
  return text;
}

/** A picture entry in the shape buildPdf takes. @param {number} width @param {number} height */
function picture(width, height) {
  return { bytes: jpegHeader(width, height), width, height };
}

describe('orientFor', () => {
  it('turns A4 and Letter sideways for a Wide picture', () => {
    expect(orientFor('a4', PAGE_SIZES.wide)).toEqual({ w: 841.89, h: 595.28 });
    expect(orientFor('letter', PAGE_SIZES.wide)).toEqual({ w: 792, h: 612 });
  });

  it('leaves a Square or a Tall picture on portrait paper', () => {
    expect(orientFor('a4', PAGE_SIZES.square)).toEqual({ w: 595.28, h: 841.89 });
    expect(orientFor('a4', PAGE_SIZES.tall)).toEqual({ w: 595.28, h: 841.89 });
    expect(orientFor(PAPER.letter, PAGE_SIZES.square)).toEqual({ w: 612, h: 792 });
    expect(orientFor(PAPER.letter, PAGE_SIZES.tall)).toEqual({ w: 612, h: 792 });
  });

  it('takes a paper size as well as a paper name', () => {
    expect(orientFor({ w: 595.28, h: 841.89 }, PAGE_SIZES.wide)).toEqual({ w: 841.89, h: 595.28 });
  });
});

describe('a Wide comic in a PDF', () => {
  it('gives every page a landscape A4 MediaBox', () => {
    const pdf = buildPdf([picture(1760, 990), picture(1760, 990)], 'a4', 'Wide test comic');
    const text = asText(pdf);
    expect(text.match(/\/MediaBox \[0 0 841\.89 595\.28\]/g)).toHaveLength(2);
    expect(text).not.toContain('/MediaBox [0 0 595.28 841.89]');
  });

  it('gives every page a landscape Letter MediaBox', () => {
    const pdf = buildPdf([picture(1760, 990), picture(1760, 990)], 'letter');
    const text = asText(pdf);
    expect(text.match(/\/MediaBox \[0 0 792 612\]/g)).toHaveLength(2);
    expect(text).not.toContain('/MediaBox [0 0 612 792]');
  });

  it('keeps the picture the right way round (16:9, not stretched)', () => {
    const text = asText(buildPdf([picture(1760, 990)], 'a4'));
    // Landscape A4: 841.89 - 2 x 18 = 805.89 points wide, and 559.28 less the
    // margin is the room in height, so 805.89 x 990 / 1760 = 453.31 tall.
    expect(text).toContain('805.89 0 0 453.31 18 ');
    expect(text).toContain('/Width 1760 /Height 990');
  });

  it('leaves a Tall or Square comic on portrait paper', () => {
    const tall = asText(buildPdf([picture(1240, 1754)], 'a4'));
    expect(tall).toContain('/MediaBox [0 0 595.28 841.89]');
    const square = asText(buildPdf([picture(1240, 1240)], 'letter'));
    expect(square).toContain('/MediaBox [0 0 612 792]');
  });
});

describe('printCss', () => {
  it('asks for landscape paper for a Wide page', () => {
    expect(printCss(PAGE_SIZES.wide)).toContain('landscape');
    expect(printCss('wide')).toContain('landscape');
  });

  it('is the old A4 portrait CSS for a Tall page, byte for byte', () => {
    expect(printCss(PAGE_SIZES.tall)).toBe(OLD_A4_PORTRAIT_CSS);
  });

  it('keeps a Square page portrait', () => {
    expect(printCss(PAGE_SIZES.square)).toContain('portrait');
    expect(printCss(PAGE_SIZES.square)).not.toContain('landscape');
  });

  it('still hides everything else on the paper', () => {
    const css = printCss(PAGE_SIZES.wide);
    expect(css).toContain('body > *:not(.export-print-sheet) { display: none !important; }');
    expect(css).toContain('break-after: page;');
  });
});

describe('printImageWidth', () => {
  it('is the page width, so a Wide page is drawn at 1760 units', () => {
    expect(printImageWidth(PAGE_SIZES.wide)).toBe(1760);
    expect(printImageWidth(PAGE_SIZES.tall)).toBe(1240);
    expect(printImageWidth(PAGE_SIZES.square)).toBe(1240);
    expect(printImageWidth('wide')).toBe(1760);
  });
});

/**
 * Review fix 1: the toolbar's Print frame is not the read sheet of pictures,
 * so it needs its own paper. printCss hides every child of <body> but
 * `.export-print-sheet`; the frame's pages are `.print-page`, so handing that
 * CSS to the frame printed blank sheets.
 */
describe('printFrameCss', () => {
  it('hides nothing at all', () => {
    for (const shape of ['tall', 'wide', 'square']) {
      expect(printFrameCss(PAGE_SIZES[shape]), shape).not.toContain('display: none');
      expect(printFrameCss(PAGE_SIZES[shape]), shape).not.toContain('body > *');
      expect(printFrameCss(PAGE_SIZES[shape]), shape).not.toContain('.export-print-sheet');
    }
  });

  it('keeps main\'s paper for a Tall page: 10 mm and no @page size', () => {
    // git show origin/main:src/packages/pdf/index.js had exactly this rule.
    expect(printFrameCss(PAGE_SIZES.tall).trim()).toBe('@page { margin: 10mm; }');
    expect(printFrameCss('tall')).toBe(printFrameCss(PAGE_SIZES.tall));
    // No shape, no size: the frame does what the app does and means Tall.
    expect(printFrameCss(undefined)).toBe(printFrameCss(PAGE_SIZES.tall));
  });

  it('asks for landscape A4 for a Wide page, with the same 10 mm', () => {
    const css = printFrameCss(PAGE_SIZES.wide);
    expect(css).toContain('@page { size: A4 landscape; margin: 10mm; }');
    expect(printFrameCss('wide')).toBe(css);
  });

  it('keeps a Square page portrait on main\'s paper', () => {
    expect(printFrameCss(PAGE_SIZES.square).trim()).toBe('@page { margin: 10mm; }');
  });

  it('is not printCss: the read sheet\'s rules stay out of the frame', () => {
    expect(printCss(PAGE_SIZES.tall)).not.toBe(printFrameCss(PAGE_SIZES.tall));
  });
});
