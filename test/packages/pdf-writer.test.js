/**
 * Unit tests for the PDF package's pure writer (plan D1). Node environment:
 * no DOM, no canvas. The pictures are hand-made JPEG headers, so the tests
 * never need a real encoder.
 */
import { describe, it, expect } from 'vitest';
import {
  PAPER,
  MARGIN,
  jpegSize,
  escapePdfText,
  paperSize,
  placeImage,
  buildPdf,
  buildPdfChunks,
  buildPdfBlob,
} from '../../src/packages/pdf/writer.js';

/**
 * A tiny, valid JPEG: SOI, an optional segment, the frame header and EOI.
 * @param {number} width
 * @param {number} height
 * @param {number[] | null} [app] bytes of an APP0-style segment, with its marker
 * @returns {Uint8Array}
 */
function jpegHeader(width, height, app = null) {
  const bytes = [0xff, 0xd8];
  if (app) bytes.push(...app);
  bytes.push(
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
  );
  return new Uint8Array(bytes);
}

/** Decode bytes as one character per byte, so offsets can be checked. */
function asText(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
  return text;
}

/** @param {number} width @param {number} height */
function picture(width, height) {
  return { bytes: jpegHeader(width, height), width, height };
}

describe('jpegSize', () => {
  it('reads the size from a frame header', () => {
    expect(jpegSize(jpegHeader(32, 16))).toEqual({ width: 32, height: 16 });
    expect(jpegSize(jpegHeader(1240, 1754))).toEqual({ width: 1240, height: 1754 });
  });

  it('skips segments by their length, even when their data looks like a marker', () => {
    // APP0, length 6: four bytes of data that include FF FF, which a naive
    // walker would mistake for the next marker.
    const app = [0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0xff, 0xff];
    expect(jpegSize(jpegHeader(40, 30, app))).toEqual({ width: 40, height: 30 });
  });

  it('says plainly that other bytes are not a JPEG', () => {
    expect(() => jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toThrow(/not a JPEG/);
    expect(() => jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toThrow(/no size header/);
    expect(() => jpegSize(/** @type {any} */ ('nope'))).toThrow(/Uint8Array/);
  });
});

describe('paper and placement', () => {
  it('knows A4 and Letter in points', () => {
    expect(PAPER.a4).toEqual({ w: 595.28, h: 841.89 });
    expect(PAPER.letter).toEqual({ w: 612, h: 792 });
    expect(paperSize('letter')).toEqual({ w: 612, h: 792 });
    expect(paperSize('LETTER')).toEqual({ w: 612, h: 792 });
    expect(paperSize()).toEqual(PAPER.a4);
    expect(paperSize('a5')).toEqual(PAPER.a4);
  });

  it('centres a picture and keeps its shape inside the margin', () => {
    const placed = placeImage({ width: 100, height: 50 }, PAPER.a4);
    expect(placed.w).toBeCloseTo(595.28 - MARGIN * 2, 2);
    expect(placed.h).toBeCloseTo((595.28 - MARGIN * 2) / 2, 2);
    expect(placed.x).toBeCloseTo(MARGIN, 2);
    expect(placed.y).toBeCloseTo((841.89 - placed.h) / 2, 2);
    expect(placed.y).toBeGreaterThan(MARGIN);
  });

  it('fits a tall picture by height instead', () => {
    const placed = placeImage({ width: 1240, height: 1754 }, PAPER.letter);
    expect(placed.h).toBeCloseTo(792 - MARGIN * 2, 2);
    expect(placed.w).toBeLessThan(612 - MARGIN * 2);
  });
});

describe('escapePdfText', () => {
  it('escapes brackets and backslashes and drops what is not ASCII', () => {
    expect(escapePdfText('A (b) \\ c')).toBe('A \\(b\\) \\\\ c');
    expect(escapePdfText('JJ & Mikey!')).toBe('JJ & Mikey!');
    expect(escapePdfText('héllo — 😀')).toBe('h?llo ? ?');
    expect(escapePdfText('Tab\there')).toBe('Tab?here');
    expect(escapePdfText(null)).toBe('');
  });
});

describe('buildPdf', () => {
  it('writes a PDF header, a page tree and one page per picture', () => {
    const pdf = buildPdf([picture(100, 50), picture(200, 300), picture(10, 10)], 'a4', 'My comic');
    const text = asText(pdf);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/Count 3');
    expect(text).toContain('/Kids [4 0 R 7 0 R 10 0 R]');
    expect(text.match(/\/Type \/Page /g)).toHaveLength(3);
    expect(text.match(/\/Subtype \/Image/g)).toHaveLength(3);
    expect(text).toContain('/Filter /DCTDecode');
    expect(text).toContain('/Producer (Comic Studio)');
    expect(text).toContain('/Title (My comic)');
  });

  it('uses the paper for every MediaBox and the right margin', () => {
    // A picture wider than it is tall gets the paper sideways (orientFor).
    const a4 = asText(buildPdf([picture(100, 50)], 'a4'));
    expect(a4).toContain('/MediaBox [0 0 841.89 595.28]');
    expect(a4).toContain('805.89 0 0 402.95 18 ');
    expect(a4).toContain('/Im0 Do');

    const letter = asText(buildPdf([picture(100, 50)], 'letter'));
    expect(letter).toContain('/MediaBox [0 0 792 612]');
  });

  it('holds the picture bytes once, with the right length', () => {
    const page = picture(32, 16);
    const pdf = buildPdf([page], 'a4');
    const text = asText(pdf);
    expect(text).toContain(`/Width 32 /Height 16`);
    expect(text).toContain(`/Length ${page.bytes.length} >>\nstream\n`);
    expect(pdf.length).toBeGreaterThan(page.bytes.length);
    // The JPEG's own start marker is in there, right after "stream\n".
    const at = text.indexOf('/DCTDecode');
    const start = text.indexOf('stream\n', at) + 'stream\n'.length;
    expect(pdf[start]).toBe(0xff);
    expect(pdf[start + 1]).toBe(0xd8);
  });

  it('reads the size from the JPEG when the page does not carry one', () => {
    const pdf = buildPdf([{ bytes: jpegHeader(300, 200) }], 'a4');
    expect(asText(pdf)).toContain('/Width 300 /Height 200');
  });

  it('points every xref entry at its object', () => {
    const pdf = buildPdf([picture(100, 50), picture(60, 90)], 'a4');
    const text = asText(pdf);
    const xrefAt = text.lastIndexOf('\nxref\n') + 1;
    expect(xrefAt).toBeGreaterThan(1);
    const table = text.slice(xrefAt + 'xref\n'.length).split('\n');
    expect(table[0]).toBe('0 10');
    expect(table[1]).toBe('0000000000 65535 f ');
    for (let n = 1; n <= 9; n += 1) {
      const line = table[n + 1];
      expect(line.endsWith(' 00000 n ')).toBe(true);
      const at = Number(line.slice(0, 10));
      expect(at).toBeGreaterThan(0);
      expect(text.slice(at, at + `${n} 0 obj`.length)).toBe(`${n} 0 obj`);
    }
    const startxref = Number(text.slice(text.lastIndexOf('startxref\n') + 'startxref\n'.length).split('\n')[0]);
    expect(text.slice(startxref, startxref + 5)).toBe('xref\n');
    expect(text).toContain('/Size 10 /Root 1 0 R /Info 3 0 R');
  });

  it('refuses an empty comic or a page without a picture', () => {
    expect(() => buildPdf([], 'a4')).toThrow(/at least one page/);
    expect(() => buildPdf([{ bytes: new Uint8Array(0) }])).toThrow(/no picture/);
  });
});

describe('buildPdfBlob', () => {
  it('makes a PDF Blob without joining the chunks', async () => {
    const pages = [picture(100, 50), picture(200, 300)];
    const blob = buildPdfBlob(pages, 'a4', 'My comic');
    expect(blob.type).toBe('application/pdf');
    const joined = buildPdf(pages, 'a4', 'My comic');
    expect(blob.size).toBe(joined.length);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(asText(bytes)).toBe(asText(joined));
    expect(blob.size).toBe(buildPdfChunks(pages, 'a4', 'My comic').reduce((n, c) => n + c.length, 0));
  });

  it('refuses an empty comic the same way as buildPdf', () => {
    expect(() => buildPdfBlob([], 'a4')).toThrow(/at least one page/);
  });
});
