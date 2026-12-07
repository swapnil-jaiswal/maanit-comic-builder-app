/**
 * Which files the images package accepts (plan B5 "oversized or broken files
 * are rejected with a friendly message").
 *
 * Pure checks only, so the rules are unit-tested without a file picker.
 */
import { LIMITS } from '../../format/comic.js';

/** The biggest file a child may pick. Bigger photos are refused, not chewed on. */
export const MAX_PICTURE_BYTES = 25 * 1024 * 1024;
/** The two types the image store and format v1 accept. */
export const PICTURE_TYPES = Object.freeze(['image/png', 'image/jpeg']);

const BY_EXTENSION = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
});

/**
 * The MIME type to work with: the file's own type when it is one we accept,
 * otherwise the one its name suggests (`photo.JPG` from a camera).
 * @param {{ name?: string, type?: string }} file
 * @returns {'image/png' | 'image/jpeg' | null}
 */
export function pictureMime(file) {
  if (!file || typeof file !== 'object') return null;
  if (PICTURE_TYPES.includes(file.type)) return file.type;
  const name = typeof file.name === 'string' ? file.name : '';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return BY_EXTENSION[name.slice(dot + 1).toLowerCase()] || null;
}

/**
 * Check a picked file before decoding it.
 * @param {{ name?: string, type?: string, size?: number } | null | undefined} file
 * @returns {{ ok: true, mime: 'image/png' | 'image/jpeg', size: number } |
 *           { ok: false, message: string }}
 */
export function checkPictureFile(file) {
  if (!file || typeof file !== 'object') return { ok: false, message: 'Please choose a picture.' };
  const size = Number(file.size);
  if (!Number.isFinite(size) || size <= 0) return { ok: false, message: 'That file is empty. Please choose another picture.' };
  if (size > MAX_PICTURE_BYTES) {
    const mb = (size / (1024 * 1024)).toFixed(1);
    return { ok: false, message: `That picture is ${mb} MB. Please choose one under ${MAX_PICTURE_BYTES / (1024 * 1024)} MB.` };
  }
  const mime = pictureMime(file);
  if (!mime) return { ok: false, message: 'Please choose a PNG or JPEG picture.' };
  return { ok: true, mime, size };
}

/** The longest side an imported picture keeps (docs/FORMAT.md limits). */
export const MAX_PICTURE_SIDE = LIMITS.maxImageSide;

/** The most pixels a picture may have before it is decoded (about 16 MP). */
export const MAX_PICTURE_PIXELS = 16 * 1000 * 1000;
/** The longest side a picture may have before it is decoded. */
export const MAX_DECODE_SIDE = 8000;
/**
 * How much of a file the size probe reads. A camera photo puts its EXIF block
 * before the size, and a big EXIF can pass 64 KB, so read a megabyte; the
 * parser below stops at the size and never walks further than the bytes given.
 */
export const MAX_SIZE_SCAN = 1024 * 1024;

const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Object.freeze([0xff, 0xd8, 0xff]);

/** The most chunks the PNG walk will look at before it calls a file broken. */
const MAX_PNG_CHUNKS = 1000;

/**
 * Does this really look like a PNG with a picture in it? A PNG is a chain of
 * chunks: a signature and a size header are not a picture, so at least one IDAT
 * chunk (the pixels, compressed) and the IEND chunk (the end) must be there too.
 * The walk follows each chunk's length, bounded in both chunks and bytes, so a
 * broken or hand-made file cannot keep it here.
 *
 * The app reads a megabyte of the file, so a very large real PNG can stop
 * before its end. That is not damage: once pixel data has been seen, bytes that
 * simply run out are accepted. Bytes that run out before any IDAT are not.
 * @param {Uint8Array} b at least the signature and the IHDR chunk
 * @returns {boolean}
 */
function pngHasPixels(b) {
  let at = 8;
  let pixels = false;
  for (let n = 0; n < MAX_PNG_CHUNKS; n += 1) {
    if (at + 8 > b.length) return pixels;
    // The chunk's length counts its data only, and must fit in 31 bits.
    const length = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
    if (length > 0x7fffffff) return false;
    const type = String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
    if (!/^[A-Za-z]{4}$/.test(type)) return false;
    if (n === 0 && type !== 'IHDR') return false;
    if (type === 'IDAT') pixels = true;
    if (type === 'IEND') return pixels;
    const next = at + 12 + length; // length + type + data + CRC
    if (next <= at) return false;
    if (next > b.length) return pixels; // the bytes given stop partway through
    at = next;
  }
  // A thousand chunks without an end is not a picture a child made.
  return false;
}

/**
 * The real picture type, from the bytes themselves. A file's name or declared
 * type is never trusted: only a complete PNG signature or a JPEG start-of-image
 * marker counts.
 * @param {Uint8Array | null | undefined} bytes
 * @returns {'image/png' | 'image/jpeg' | null}
 */
export function pictureSignature(bytes) {
  if (!bytes || typeof bytes.length !== 'number') return null;
  if (bytes.length >= 8 && PNG_SIGNATURE.every((value, i) => bytes[i] === value)) return 'image/png';
  if (bytes.length >= 3 && JPEG_SIGNATURE.every((value, i) => bytes[i] === value)) return 'image/jpeg';
  return null;
}

/**
 * Read a PNG's or JPEG's width and height from its bytes, without decoding it,
 * so a huge picture can be refused before it fills the memory of the old
 * laptop. A picture whose type or size cannot be read gives null.
 * @param {Uint8Array} bytes the start of the file (up to MAX_SIZE_SCAN is enough)
 * @returns {{ width: number, height: number } | null} null if unknown
 */
export function pictureSize(bytes) {
  const b = bytes;
  if (!b || typeof b.length !== 'number') return null;
  if (pictureSignature(b) === 'image/png') {
    // The IHDR chunk must come first; its width and height are at bytes 16..23.
    if (b.length < 24) return null;
    if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
    // A header alone is not a picture: the pixel data and the end must follow.
    if (!pngHasPixels(b)) return null;
    const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const width = u32(16);
    const height = u32(20);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (pictureSignature(b) === 'image/jpeg') {
    // Walk the segments until the start-of-frame that holds the size. The loop
    // is bounded by the bytes the caller supplied, so a photo with a huge EXIF
    // block still works and a broken file cannot keep us here forever.
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      // Markers with no length: SOI, EOI, restart markers and TEM.
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      if (marker === 0xda) return null; // the scan began before any frame header
      const length = (b[i + 2] << 8) + b[i + 3];
      if (length < 2) return null;
      // Start-of-frame markers hold the size (not DHT c4, JPG c8 or DAC cc).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        const height = (b[i + 5] << 8) + b[i + 6];
        const width = (b[i + 7] << 8) + b[i + 8];
        return width > 0 && height > 0 ? { width, height } : null;
      }
      i += 2 + length;
    }
  }
  return null;
}

/**
 * Is this picture small enough to decode?
 * @param {{ width: number, height: number } | null} size
 */
export function sizeAllowed(size) {
  // An unreadable size is a refusal: without it the limits cannot be checked.
  if (!size) return false;
  return size.width > 0 && size.height > 0 && size.width * size.height <= MAX_PICTURE_PIXELS &&
    Math.max(size.width, size.height) <= MAX_DECODE_SIDE;
}

/**
 * Read the start of a picked or pasted picture and check the bytes themselves.
 * The head is read once so the caller can use the same bytes for a second check.
 * @param {Blob | File} file
 * @returns {Promise<{ ok: true, mime: 'image/png' | 'image/jpeg', size: { width: number, height: number }, head: Uint8Array } |
 *                   { ok: false, message: string }>}
 */
export async function checkPictureBytes(file) {
  if (!file || typeof file.slice !== 'function') return { ok: false, message: 'Please choose a picture.' };
  const head = new Uint8Array(await file.slice(0, MAX_SIZE_SCAN).arrayBuffer());
  const mime = pictureSignature(head);
  if (!mime) return { ok: false, message: 'That picture is not a PNG or JPEG.' };
  const size = pictureSize(head);
  if (!size) return { ok: false, message: 'That picture could not be read. Please try another one.' };
  if (!sizeAllowed(size)) {
    return { ok: false, message: 'That picture has too many pixels for this laptop. Try a smaller photo.' };
  }
  return { ok: true, mime, size, head };
}
