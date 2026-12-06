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
