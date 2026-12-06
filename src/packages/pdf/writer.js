/**
 * A tiny PDF writer (plan D1, milestone M4).
 *
 * The app has no PDF library, so this builds PDF 1.4 by hand. It is small on
 * purpose: every page is one JPEG, so a file is a catalog, a page tree, three
 * objects per page (the page, its drawing commands and the picture) and an
 * xref table. Nothing is compressed and no fonts are embedded, because the
 * words in a comic are part of the picture.
 *
 * Everything is collected as byte chunks and joined once at the end, so a
 * 15-page comic never copies the picture bytes again and again (plan B7).
 *
 * This module is pure: no DOM, no Fabric, no browser APIs except TextEncoder.
 */

/** Paper sizes in PDF points (1/72 inch), portrait. */
export const PAPER = Object.freeze({
  a4: Object.freeze({ w: 595.28, h: 841.89 }),
  letter: Object.freeze({ w: 612, h: 792 }),
});

/** White space kept around the picture on every side, in points. */
export const MARGIN = 18;

/** Markers that start a frame: SOF0 (baseline), SOF1 (extended) and SOF2 (progressive). */
const SOF_MARKERS = [0xc0, 0xc1, 0xc2];

/**
 * Read the width and height out of a JPEG's frame header.
 *
 * Walks the marker segments after the FF D8 start marker until it reaches the
 * frame header (SOF0, SOF1 or SOF2) and returns its size. Segments without a
 * length (restart markers, fill bytes) are skipped.
 *
 * @param {Uint8Array} bytes the whole JPEG file
 * @returns {{ width: number, height: number }}
 * @throws {Error} when the bytes are not a JPEG, or it has no size header
 */
export function jpegSize(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error('A JPEG picture must be given as a Uint8Array.');
  }
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error('That is not a JPEG picture: it does not start with FF D8.');
  }
  let pos = 2;
  while (pos < bytes.length - 1) {
    if (bytes[pos] !== 0xff) {
      pos += 1; // padding between segments; keep looking for a marker
      continue;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xff) {
      pos += 1; // a fill byte before the real marker
      continue;
    }
    pos += 2;
    // Markers that carry no length field.
    if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (pos + 1 >= bytes.length) break;
    const length = (bytes[pos] << 8) | bytes[pos + 1];
    if (length < 2) throw new Error('That JPEG picture is broken: a segment has a bad length.');
    if (SOF_MARKERS.indexOf(marker) !== -1) {
      if (pos + 6 >= bytes.length) break;
      const height = (bytes[pos + 3] << 8) | bytes[pos + 4];
      const width = (bytes[pos + 5] << 8) | bytes[pos + 6];
      if (!width || !height) throw new Error('That JPEG picture has no width or height.');
      return { width, height };
    }
    if (marker === 0xda) break; // start of scan: the headers are over
    pos += length;
  }
  throw new Error('That JPEG picture has no size header (SOF0, SOF1 or SOF2).');
}

/**
 * Make text safe for a PDF string: escape ( ) and backslash, and replace
 * anything that is not plain ASCII with "?" (PDF strings here are bytes, and
 * a comic title may hold emoji or accents).
 * @param {unknown} value
 * @returns {string}
 */
export function escapePdfText(value) {
  const text = value === undefined || value === null ? '' : String(value);
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += `\\${text[i]}`;
    } else if (code < 0x20 || code > 0x7e) {
      // An emoji is two code units; give it one "?" rather than two.
      if (code >= 0xd800 && code <= 0xdbff) i += 1;
      out += '?';
    } else {
      out += text[i];
    }
  }
  return out;
}

/**
 * Find a paper size by name ("a4", "letter") or take one as { w, h }.
 * An unknown or missing name means A4.
 * @param {string | { w: number, h: number }} [paper]
 * @returns {{ w: number, h: number }}
 */
export function paperSize(paper) {
  if (paper && typeof paper === 'object' && Number.isFinite(paper.w) && Number.isFinite(paper.h)) {
    return { w: paper.w, h: paper.h };
  }
  const key = String(paper || 'a4').toLowerCase();
  return PAPER[key] || PAPER.a4;
}

/** A number for the PDF, with at most two decimals and no trailing zeros. */
function num(value) {
  return String(Math.round(value * 100) / 100);
}

/**
 * The paper, turned sideways when the picture is wider than it is tall.
 *
 * A Wide comic page (1760 x 990) is printed landscape so it fills the sheet
 * instead of sitting in a band across the middle of a tall one. A Square page
 * keeps portrait paper: its paper is taller than it is wide, and a square
 * picture centred on it with white above and below is what the child sees on
 * the screen. A Tall page never changes.
 *
 * @param {string | { w: number, h: number }} [paper] "a4" (the default) or "letter"
 * @param {{ width: number, height: number } | undefined | null} [imageSize]
 *   the page's own size in page units
 * @returns {{ w: number, h: number }} the paper as it is printed, in points
 */
export function orientFor(paper, imageSize) {
  const size = paperSize(paper);
  const wide = Boolean(
    imageSize
    && Number.isFinite(imageSize.width) && Number.isFinite(imageSize.height)
    && imageSize.width > imageSize.height,
  );
  if (wide && size.w < size.h) return { w: size.h, h: size.w };
  return { w: size.w, h: size.h };
}

/**
 * How big a picture is drawn on the paper: centred, keeping its shape, with
 * the margin all round.
 * @param {{ width: number, height: number }} image
 * @param {{ w: number, h: number }} size
 * @returns {{ w: number, h: number, x: number, y: number }}
 */
export function placeImage(image, size) {
  const roomW = Math.max(1, size.w - MARGIN * 2);
  const roomH = Math.max(1, size.h - MARGIN * 2);
  const scale = Math.min(roomW / image.width, roomH / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  return { w, h, x: (size.w - w) / 2, y: (size.h - h) / 2 };
}

/**
 * Build a PDF 1.4 file with one page per JPEG.
 *
 * Each page gets a JPEG drawn centred on the paper, scaled to fit inside an
 * 18 pt margin without changing its shape. A page that is wider than it is
 * tall gets the paper sideways (see orientFor), so a Wide comic is landscape
 * on A4 and on Letter. The bytes are collected as chunks and returned as they
 * are, so a caller can wrap them in a Blob without the file ever being copied
 * once more (see buildPdfBlob).
 *
 * @param {{ bytes: Uint8Array, width?: number, height?: number }[]} pages
 *   one entry per page; width and height are read from the JPEG when missing
 * @param {string | { w: number, h: number }} [paper] "a4" (the default) or "letter"
 * @param {string} [title] the comic's title, for the PDF's /Info dictionary
 * @returns {Uint8Array[]} the finished file, in order
 * @throws {Error} when there is no page, or a page is not a JPEG
 */
export function buildPdfChunks(pages, paper = 'a4', title = 'Comic') {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('A PDF needs at least one page.');
  }
  const count = pages.length;
  // Three objects per page (page, contents, picture) after catalog, tree and info.
  const objectCount = 3 + count * 3;

  const encoder = new TextEncoder();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let offset = 0;
  const offsets = new Array(objectCount + 1).fill(0);

  /** @param {Uint8Array} data */
  const push = (data) => {
    chunks.push(data);
    offset += data.length;
  };
  /** @param {string} text ASCII only, except for the values we escape elsewhere */
  const put = (text) => push(encoder.encode(text));
  /** @param {number} number */
  const openObject = (number) => {
    offsets[number] = offset;
    put(`${number} 0 obj\n`);
  };
  const closeObject = () => put('endobj\n');

  // Header, then a comment of high bytes: it tells tools the file is binary.
  put('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const kids = [];
  for (let i = 0; i < count; i += 1) kids.push(`${4 + i * 3} 0 R`);

  openObject(1);
  put('<< /Type /Catalog /Pages 2 0 R >>\n');
  closeObject();

  openObject(2);
  put(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${count} >>\n`);
  closeObject();

  openObject(3);
  put(`<< /Title (${escapePdfText(title)}) /Producer (Comic Studio) >>\n`);
  closeObject();

  for (let i = 0; i < count; i += 1) {
    const page = pages[i];
    const bytes = page && page.bytes;
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) {
      throw new Error(`Page ${i + 1} has no picture to put in the PDF.`);
    }
    const fromHeader = Number.isFinite(page.width) && Number.isFinite(page.height) && page.width > 0 && page.height > 0
      ? { width: page.width, height: page.height }
      : jpegSize(bytes);
    // Each page asks for its own paper: landscape for a Wide page (orientFor).
    const size = orientFor(paper, fromHeader);
    const placed = placeImage(fromHeader, size);
    const content = encoder.encode(
      `q\n${num(placed.w)} 0 0 ${num(placed.h)} ${num(placed.x)} ${num(placed.y)} cm\n/Im0 Do\nQ\n`,
    );
    const pageObject = 4 + i * 3;
    const contentsObject = pageObject + 1;
    const imageObject = pageObject + 2;

    openObject(pageObject);
    put(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(size.w)} ${num(size.h)}]`
        + ` /Resources << /XObject << /Im0 ${imageObject} 0 R >> >>`
        + ` /Contents ${contentsObject} 0 R >>\n`,
    );
    closeObject();

    openObject(contentsObject);
    put(`<< /Length ${content.length} >>\nstream\n`);
    push(content);
    put('endstream\n');
    closeObject();

    openObject(imageObject);
    put(
      '<< /Type /XObject /Subtype /Image'
        + ` /Width ${fromHeader.width} /Height ${fromHeader.height}`
        + ' /ColorSpace /DeviceRGB /BitsPerComponent 8'
        + ` /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`,
    );
    push(bytes);
    put('\nendstream\n');
    closeObject();
  }

  const startxref = offset;
  put(`xref\n0 ${objectCount + 1}\n`);
  put('0000000000 65535 f \n');
  for (let n = 1; n <= objectCount; n += 1) {
    put(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  }
  put(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R /Info 3 0 R >>\n`);
  put(`startxref\n${startxref}\n%%EOF\n`);

  return chunks;
}

/**
 * Join the chunks of a PDF into one array of bytes.
 * @param {Uint8Array[]} chunks
 * @returns {Uint8Array}
 */
function joinChunks(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const file = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    file.set(chunk, at);
    at += chunk.length;
  }
  return file;
}

/**
 * The PDF as one array of bytes, ready for a download or a test.
 * This copies every picture once; the app uses buildPdfBlob instead.
 * @param {{ bytes: Uint8Array, width?: number, height?: number }[]} pages
 * @param {string | { w: number, h: number }} [paper]
 * @param {string} [title]
 * @returns {Uint8Array}
 */
export function buildPdf(pages, paper = 'a4', title = 'Comic') {
  return joinChunks(buildPdfChunks(pages, paper, title));
}

/**
 * The PDF as a Blob, without joining the chunks: the browser can take them
 * as they are, so a 15-page comic is never held in memory twice (plan B7).
 * @param {{ bytes: Uint8Array, width?: number, height?: number }[]} pages
 * @param {string | { w: number, h: number }} [paper]
 * @param {string} [title]
 * @returns {Blob}
 */
export function buildPdfBlob(pages, paper = 'a4', title = 'Comic') {
  return new Blob(buildPdfChunks(pages, paper, title), { type: 'application/pdf' });
}
