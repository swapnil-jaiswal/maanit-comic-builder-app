/**
 * Taking the place a picture was taken out of it.
 *
 * A photo from a phone or a camera can carry EXIF or XMP data in its first
 * bytes. That data often holds the GPS spot where the picture was shot, so
 * nothing goes into My cast until it has been taken out. This file walks the
 * PNG chunks or the JPEG markers by hand and keeps every other byte exactly as
 * it was, so it runs in node (tests) and in the browser alike - no canvas, no
 * DOM, and no re-encoding of the picture.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The keyword PNG writers use for an XMP packet inside a text chunk. */
const XMP_KEYWORD = 'XML:com.adobe.xmp';
const TEXT_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt']);
const MIMES = new Set(['image/png', 'image/jpeg']);

// JPEG markers we name; everything else is copied as it is.
const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP1 = 0xe1;

const WRONG_TYPE = 'My cast keeps PNG and JPEG pictures only.';

/** @returns {'image/png'|'image/jpeg'} the type, or throws for anything else */
function pictureType(mime) {
  const type = typeof mime === 'string' ? mime.toLowerCase().trim() : '';
  if (!MIMES.has(type)) throw new Error(WRONG_TYPE);
  return type;
}

/** @returns {Uint8Array} the same bytes, whatever wrapper they came in */
function asBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  throw new Error('A picture is needed as bytes.');
}

/**
 * Keep the given [start, end) ranges of the input, in order.
 * @param {Uint8Array} bytes
 * @param {Array<[number, number]>} ranges
 * @returns {Uint8Array}
 */
function keep(bytes, ranges) {
  let total = 0;
  for (const [start, end] of ranges) total += end - start;
  const out = new Uint8Array(total);
  let at = 0;
  for (const [start, end] of ranges) {
    out.set(bytes.subarray(start, end), at);
    at += end - start;
  }
  return out;
}

/** @returns {string} the four letters of a PNG chunk type */
function chunkType(bytes, at) {
  return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
}

/** @returns {boolean} all four bytes are the letters a chunk type is made of */
function isChunkType(type) {
  for (let i = 0; i < 4; i++) {
    const c = type.charCodeAt(i);
    const letter = (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
    if (!letter) return false;
  }
  return true;
}

/**
 * The keyword that starts a tEXt, zTXt or iTXt chunk: up to the NUL byte.
 * @returns {string}
 */
function textKeyword(bytes, at, size) {
  let end = at;
  const stop = at + Math.min(size, 80);
  while (end < stop && bytes[end] !== 0) end++;
  let word = '';
  for (let i = at; i < end; i++) word += String.fromCharCode(bytes[i]);
  return word;
}

/**
 * Walk the PNG chunks and note which ones to drop.
 * @param {Uint8Array} bytes
 * @returns {{ kept: Array<[number, number]>, found: boolean }}
 */
function parsePng(bytes) {
  const length = bytes.length;
  if (length < 8) throw new Error('That picture is not a PNG file.');
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) throw new Error('That picture is not a PNG file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept = [[0, 8]]; // the signature always stays
  let found = false;
  let first = true;
  let at = 8;
  for (;;) {
    // A chunk is 4 length bytes, 4 type bytes, the data, then 4 CRC bytes.
    if (at + 8 > length) throw new Error('That PNG stops before its end.');
    const size = view.getUint32(at);
    if (size > 0x7fffffff) throw new Error('That PNG has a chunk that is too big to read.');
    const end = at + 12 + size;
    if (end > length) throw new Error('That PNG stops before its end.');
    const type = chunkType(bytes, at + 4);
    if (!isChunkType(type)) throw new Error('That PNG has a broken chunk name.');
    if (first && (type !== 'IHDR' || size !== 13)) throw new Error('That PNG does not start with its header.');
    first = false;
    if (type === 'eXIf') found = true;
    else if (TEXT_CHUNKS.has(type) && textKeyword(bytes, at + 8, size) === XMP_KEYWORD) found = true;
    else kept.push([at, end]);
    at = end;
    if (type === 'IEND') {
      if (size !== 0) throw new Error('That PNG has a broken end.');
      // Anything after the end is left alone, byte for byte.
      if (at < length) kept.push([at, length]);
      return { kept, found };
    }
  }
}

/**
 * Walk the JPEG markers up to the start of the picture data, noting whether an
 * APP1 segment (Exif or XMP - both live there) was seen. Every segment except
 * APP1 is kept; from SOS onward the rest of the file is copied as it is.
 * @param {Uint8Array} bytes
 * @returns {{ kept: Array<[number, number]>, found: boolean }}
 */
function parseJpeg(bytes) {
  const length = bytes.length;
  if (length < 2 || bytes[0] !== 0xff || bytes[1] !== SOI) {
    throw new Error('That picture is not a JPEG file.');
  }
  const kept = [[0, 2]]; // SOI always stays
  let found = false;
  let at = 2;
  for (;;) {
    if (at >= length) throw new Error('That JPEG stops before its end.');
    if (bytes[at] !== 0xff) throw new Error('That JPEG has a broken marker.');
    // Fill bytes: a marker may be written as FF FF ... FF <code>.
    let code = at;
    while (code < length && bytes[code] === 0xff) code++;
    if (code >= length) throw new Error('That JPEG stops before its end.');
    const marker = bytes[code];
    // The scan itself: keep everything from here on (SOS header + picture data).
    if (marker === SOS || marker === EOI) {
      kept.push([at, length]);
      break;
    }
    // Markers with no length: TEM and the restart markers RST0-RST7.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push([at, code + 1]);
      at = code + 1;
      continue;
    }
    const head = code + 1;
    if (head + 2 > length) throw new Error('That JPEG stops before its end.');
    const size = (bytes[head] << 8) | bytes[head + 1];
    if (size < 2) throw new Error('That JPEG has a broken marker.');
    const end = head + size;
    if (end > length) throw new Error('That JPEG stops before its end.');
    if (marker === APP1) found = true;
    else kept.push([at, end]);
    at = end;
  }
  return { kept, found };
}

/** @returns {{ kept: Array<[number, number]>, found: boolean }} */
function parse(bytes, type) {
  return type === 'image/png' ? parsePng(bytes) : parseJpeg(bytes);
}

/**
 * Does this picture carry location data (EXIF or XMP)?
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @returns {boolean}
 */
export function hasLocation(bytes, mime) {
  const type = pictureType(mime);
  return parse(asBytes(bytes), type).found;
}

/**
 * Take the location data out of a PNG or JPEG picture. Every other byte stays
 * as it was, so a picture with nothing to remove comes back unchanged.
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @returns {Uint8Array}
 */
export function stripLocation(bytes, mime) {
  const type = pictureType(mime);
  const data = asBytes(bytes);
  const { kept } = parse(data, type);
  return keep(data, kept);
}

/**
 * The same, for a Blob straight out of a file input or a paste.
 * @param {Blob} blob
 * @returns {Promise<Blob>}
 */
export async function stripLocationFromBlob(blob) {
  if (!blob || typeof blob.arrayBuffer !== 'function') throw new Error(WRONG_TYPE);
  const type = pictureType(blob.type);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Blob([stripLocation(bytes, type)], { type });
}
