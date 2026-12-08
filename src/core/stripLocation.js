/**
 * Taking the place a picture was taken out of it.
 *
 * A photo from a phone or a camera can carry EXIF or XMP data in its first
 * bytes. That data often holds the GPS spot where the picture was shot, so
 * nothing goes into My cast until it has been taken out. This file walks the
 * PNG chunks or the JPEG markers by hand and keeps every other byte exactly as
 * it was, so it runs in node (tests) and in the browser alike - no canvas, no
 * DOM, and no re-encoding of the picture.
 *
 * What is taken out is the metadata, never the pixels: a JPEG keeps all of its
 * scan data (every scan of a progressive file, with their restart markers and
 * their stuffed bytes), and a PNG keeps every chunk but the ones that name a
 * place. Everything past the first end marker goes too: a phone may append a
 * second picture (a depth or gain map) after the one that is shown, and its
 * own Exif block must not travel with ours.
 *
 * Note for callers: strip the CANVAS OUTPUT, never the raw file. The app draws
 * a picked photo onto a canvas first, so the camera's Orientation tag has
 * already been honoured while decoding — and the tag itself does not survive
 * the re-encode either. Stripping the raw file instead would drop that tag
 * before anything had a chance to read it, and the picture would come out
 * sideways.
 */

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The keyword PNG writers use for an XMP packet inside a text chunk. */
const XMP_KEYWORD = 'XML:com.adobe.xmp';
/** Text chunks whose keyword says what they hold. */
const TEXT_CHUNKS = new Set(['tEXt', 'zTXt', 'iTXt']);
/** Keywords ImageMagick writes when it dumps a photo's Exif by hand. */
const RAW_PROFILE_KEYWORD = /^raw profile type/i;
/** Keywords that name a place. Matched anywhere in the keyword, in any case. */
const GPS_KEYWORD = /gps/i;
const MIMES = new Set(['image/png', 'image/jpeg']);

// JPEG markers we name; everything else is copied as it is.
const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const DNL = 0xdc;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP13 = 0xed;
/** The four letters an MPF (multi-picture) APP2 segment starts with. */
const MPF_HEAD = [0x4d, 0x50, 0x46, 0x00];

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
 * The picture with the given [start, end) ranges taken out, and with
 * everything from `end` onwards gone.
 * @param {Uint8Array} bytes
 * @param {Array<[number, number]>} drops the ranges that must not survive
 * @param {number} end where the picture really finishes
 * @returns {Uint8Array}
 */
function cut(bytes, drops, end) {
  let total = end;
  for (const [start, stop] of drops) total -= Math.min(stop, end) - Math.min(start, end);
  const out = new Uint8Array(total);
  let at = 0;
  let from = 0;
  for (const [start, stop] of drops) {
    if (start >= end) break;
    out.set(bytes.subarray(from, start), at);
    at += start - from;
    from = Math.min(stop, end);
  }
  out.set(bytes.subarray(from, end), at);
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

/** Does this text chunk's keyword say it holds Exif or a place? */
function keywordHasLocation(keyword) {
  return keyword.toLowerCase() === XMP_KEYWORD.toLowerCase()
    || RAW_PROFILE_KEYWORD.test(keyword)
    || GPS_KEYWORD.test(keyword);
}

/**
 * Walk the PNG chunks and note which ones must go. The picture ends at IEND;
 * bytes after it are dropped as well.
 * @param {Uint8Array} bytes
 * @returns {{ drops: Array<[number, number]>, end: number }}
 */
function parsePng(bytes) {
  const length = bytes.length;
  if (length < 8) throw new Error('That picture is not a PNG file.');
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) throw new Error('That picture is not a PNG file.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** @type {Array<[number, number]>} */
  const drops = [];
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
    if (type === 'eXIf') drops.push([at, end]);
    else if (TEXT_CHUNKS.has(type) && keywordHasLocation(textKeyword(bytes, at + 8, size))) drops.push([at, end]);
    at = end;
    if (type === 'IEND') {
      if (size !== 0) throw new Error('That PNG has a broken end.');
      return { drops, end: at };
    }
  }
}

/** Is this APP2 segment the multi-picture one, rather than an ICC profile? */
function isMultiPicture(bytes, at, end) {
  if (at + 4 > end) return false;
  for (let i = 0; i < MPF_HEAD.length; i++) if (bytes[at + i] !== MPF_HEAD[i]) return false;
  return true;
}

/**
 * Where the entropy-coded data that starts at `at` ends: the index of the FF
 * byte that begins the next real marker. Stuffed FF 00 bytes and the restart
 * markers are passed over, because neither of them ends the scan.
 * @param {Uint8Array} bytes
 * @param {number} at
 * @returns {number}
 */
function scanDataEnd(bytes, at) {
  const length = bytes.length;
  for (;;) {
    if (at >= length) throw new Error('That JPEG stops before its end.');
    if (bytes[at] !== 0xff) {
      at++;
      continue;
    }
    let next = at + 1;
    while (next < length && bytes[next] === 0xff) next++;
    if (next >= length) throw new Error('That JPEG stops before its end.');
    const seen = bytes[next];
    if (seen === 0x00 || (seen >= 0xd0 && seen <= 0xd7)) {
      at = next + 1;
      continue;
    }
    return at;
  }
}

/**
 * Walk the JPEG markers to the end of the picture, through every scan.
 *
 * A file is the start marker, then a run of marker segments, then one or more
 * scans: each scan header is a segment of its own, and its picture data runs
 * until a marker that is not a stuffed FF 00 and not a restart (RST0-RST7).
 * A progressive JPEG has several scans, and an APP segment may sit between any
 * of them, so the walk only stops at the first EOI. Everything from that EOI
 * on is dropped.
 *
 * Two things inside a scan are easy to get wrong: a DNL segment (the number of
 * lines) is written IN the picture data, so the scan goes on after it, and some
 * encoders pad between segments with 0x00 bytes, which are not markers at all.
 * Both are stepped over, and neither is dropped: they are bytes of the picture.
 * Only 0x00 is padding, though — any other byte that is not a marker start is a
 * broken marker and the walk stops there, rather than stepping over the rest of
 * a segment that was read short.
 * @param {Uint8Array} bytes
 * @returns {{ drops: Array<[number, number]>, end: number }}
 */
function parseJpeg(bytes) {
  const length = bytes.length;
  if (length < 2 || bytes[0] !== 0xff || bytes[1] !== SOI) {
    throw new Error('That picture is not a JPEG file.');
  }
  /** @type {Array<[number, number]>} */
  const drops = [];
  let at = 2;
  /** Inside a scan: its picture data may go on after a DNL segment. */
  let scanning = false;
  /** The bytes at `at` are picture data, not a marker. */
  let entropy = false;
  for (;;) {
    if (entropy) {
      at = scanDataEnd(bytes, at);
      entropy = false;
    }
    if (at >= length) throw new Error('That JPEG stops before its end.');
    // Between segments only 0x00 padding is allowed: any other byte that is
    // not a marker start means the segment before it was read short, and the
    // rest of that segment would otherwise be walked over as if it were padding.
    while (at < length && bytes[at] === 0x00) at++;
    if (at >= length) throw new Error('That JPEG stops before its end.');
    if (bytes[at] !== 0xff) throw new Error('That JPEG has a broken marker.');
    // Fill bytes: a marker may be written as FF FF ... FF <code>.
    let code = at;
    while (code < length && bytes[code] === 0xff) code++;
    if (code >= length) throw new Error('That JPEG stops before its end.');
    const marker = bytes[code];
    // The end of the picture: everything from here on is dropped, including a
    // second picture a phone appended after the one that is shown.
    if (marker === EOI) return { drops, end: code + 1 };
    // Markers with no length: TEM and the restart markers RST0-RST7.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at = code + 1;
      continue;
    }
    if (marker === 0x00) throw new Error('That JPEG has a broken marker.');
    const head = code + 1;
    if (head + 2 > length) throw new Error('That JPEG stops before its end.');
    const size = (bytes[head] << 8) | bytes[head + 1];
    if (size < 2) throw new Error('That JPEG has a broken marker.');
    const end = head + size;
    if (end > length) throw new Error('That JPEG stops before its end.');
    // Exif and XMP live in APP1, IPTC and Photoshop's own data in APP13, and
    // the gain map of a phone photo in an APP2 MPF segment: none may survive.
    if (marker === APP1 || marker === APP13 || (marker === APP2 && isMultiPicture(bytes, head + 2, end))) {
      drops.push([at, end]);
    }
    at = end;
    // The number of lines is written in the middle of the picture data: after
    // reading that segment the scan carries on, so the walk goes back to it.
    if (marker === DNL && scanning) {
      entropy = true;
      continue;
    }
    if (marker === SOS) {
      scanning = true;
      entropy = true;
    }
  }
}

/** @returns {{ drops: Array<[number, number]>, end: number }} */
function parse(bytes, type) {
  return type === 'image/png' ? parsePng(bytes) : parseJpeg(bytes);
}

/**
 * Does this picture carry location data (EXIF or XMP)?
 *
 * True exactly when stripLocation() would change it: a segment or chunk that
 * names a place, or bytes after the picture's own end.
 *
 * This THROWS for input it cannot walk — anything that is not a PNG or JPEG,
 * and a PNG or JPEG that is broken or stops part-way — rather than answering
 * false. "Could not read it" and "it has nothing to take out" are different
 * answers, and a caller that treats the first as the second lets broken bytes
 * through unchecked.
 * @param {Uint8Array} bytes
 * @param {string} mime
 * @returns {boolean}
 */
export function hasLocation(bytes, mime) {
  const type = pictureType(mime);
  const data = asBytes(bytes);
  const { drops, end } = parse(data, type);
  return drops.length > 0 || end < data.length;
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
  const { drops, end } = parse(data, type);
  return cut(data, drops, end);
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
