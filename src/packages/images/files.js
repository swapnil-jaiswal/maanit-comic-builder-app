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
 * Read a PNG's or JPEG's width and height from its first bytes, without
 * decoding it, so a huge picture can be refused before it fills the memory
 * of the old laptop.
 * @param {Uint8Array} bytes the start of the file (64 KB is plenty)
 * @returns {{ width: number, height: number } | null} null if unknown
 */
export function pictureSize(bytes) {
  const b = bytes;
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const u32 = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    return { width: u32(16), height: u32(20) };
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i += 1; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      const length = (b[i + 2] << 8) + b[i + 3];
      // Start-of-frame markers hold the size (not DHT c4, JPG c8 or DAC cc).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: (b[i + 5] << 8) + b[i + 6], width: (b[i + 7] << 8) + b[i + 8] };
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
  if (!size) return true; // unknown: the decoder's own limits apply
  return size.width > 0 && size.height > 0 && size.width * size.height <= MAX_PICTURE_PIXELS &&
    Math.max(size.width, size.height) <= MAX_DECODE_SIDE;
}
