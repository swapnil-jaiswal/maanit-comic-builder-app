/**
 * The reference picture, shrunk to about 1024 px before copying (owner: C4).
 *
 * ChatGPT reads a smaller picture just as well, and the old laptop does not
 * have to hold a 4000 px photo in memory to put one on the clipboard.
 */

export const REFERENCE_SIDE = 1024;

/** The line a picture that cannot be read gets, in a child's words. */
const UNREADABLE = 'That picture could not be read.';

/** True for a number the size maths can use. */
function usable(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * The shrunk size: longest side at most max, never enlarged, aspect kept,
 * whole numbers (Math.round), each at least 1.
 * @param {number} width
 * @param {number} height
 * @param {number} [max=REFERENCE_SIDE]
 * @returns {{ width: number, height: number }}
 * @throws {RangeError} when width, height or max is not a positive finite number
 */
export function referenceSize(width, height, max = REFERENCE_SIDE) {
  if (!usable(width) || !usable(height) || !usable(max)) {
    throw new RangeError('referenceSize needs a positive number for the width, the height and the largest side.');
  }
  const longest = Math.max(width, height);
  // A picture already small enough keeps its own pixels: this never grows one.
  const scale = longest > max ? max / longest : 1;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * A blob decoded to its pixels. createImageBitmap is the quick way; an <img>
 * is the older browser's way, and both leave the pixels upright.
 * @param {Blob} blob
 * @returns {Promise<ImageBitmap | HTMLImageElement>}
 */
async function decode(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      console.warn('Could not decode the picture with its orientation:', e);
      return await createImageBitmap(blob);
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = document.createElement('img');
    img.src = url;
    if (typeof img.decode === 'function') await img.decode();
    else await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * The picture drawn at its shrunk size and handed back as PNG bytes.
 * OffscreenCanvas keeps the work off the page; an old browser gets a plain
 * canvas, which does the same job a little slower.
 * @param {ImageBitmap | HTMLImageElement} source
 * @param {{ width: number, height: number }} size
 * @returns {Promise<Blob>}
 */
function encode(source, size) {
  const { width, height } = size;
  if (typeof OffscreenCanvas === 'function') {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser cannot show pictures.');
      context.drawImage(source, 0, 0, width, height);
      return canvas.convertToBlob({ type: 'image/png' });
    } catch (e) {
      console.warn('Could not shrink the picture off the page:', e);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot show pictures.');
  context.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error(UNREADABLE));
    }, 'image/png');
  });
}

/**
 * Decode (createImageBitmap), shrink to referenceSize and re-encode as image/png.
 * @param {Blob} blob PNG or JPEG bytes
 * @param {number} [max=REFERENCE_SIDE]
 * @returns {Promise<Blob>} type 'image/png'
 * @throws {Error} rejects with 'That picture could not be read.'
 */
export async function referencePicture(blob, max = REFERENCE_SIDE) {
  let source = null;
  try {
    source = await decode(blob);
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    return await encode(source, referenceSize(width, height, max));
  } catch (e) {
    console.warn('Could not prepare the reference picture:', e);
    // One line for every way a picture can fail, so the dialog has one answer.
    throw new Error(UNREADABLE, { cause: e });
  } finally {
    if (source && typeof source.close === 'function') source.close();
  }
}
