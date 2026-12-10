/**
 * Filling a panel with a picture: the bytes are cut to the panel's shape
 * before they are stored, because the format has no crop — the renderer always
 * shows the whole picture inside the object's box (images/index.js:143). So a
 * background that fills a panel without squashing is the centre part of the
 * picture that has the panel's shape (a "cover" crop), drawn 1:1 at its own
 * pixels and then placed exactly over the panel.
 *
 * The maths is A0's coverCrop, which is pure and unit-tested; only the canvas
 * work lives here. Browser only (no DOM in the unit tests).
 *
 * Two ways in, so a paste never decodes the same picture twice:
 * - cropToCover takes the file and decodes it;
 * - cropPixelsToCover takes pixels that were already read (a paste reads them
 *   to guess the kind), and cuts straight from those.
 */
import { coverCrop } from '../../core/placeInPanel.js';

/** JPEG quality, the one the picture tool re-encodes a photo with (images/index.js). */
const JPEG_QUALITY = 0.88;

/** A fresh canvas at the size asked for. */
function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/**
 * A canvas as bytes, in its own type: a JPEG photo stays a JPEG (a PNG of the
 * same photo is several times bigger), and only a picture with see-through
 * pixels becomes a PNG.
 * @param {HTMLCanvasElement} canvas
 * @param {string} type
 * @returns {Promise<Blob>}
 */
function toBlob(canvas, type) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('That picture could not be prepared.'));
    }, type, type === 'image/jpeg' ? JPEG_QUALITY : undefined);
  });
}

/** Is the crop the whole picture, give or take the rounding of one pixel? */
function sameShape(crop, width, height) {
  return crop.sw >= Number(width) - 1 && crop.sh >= Number(height) - 1;
}

/**
 * Draw one box of a picture into a fresh canvas and hand back its bytes.
 * @param {CanvasImageSource} picture
 * @param {{ sx: number, sy: number, sw: number, sh: number }} crop
 * @param {string} type
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
async function cut(picture, crop, type) {
  const canvas = canvasOf(crop.sw, crop.sh);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('That picture could not be prepared.');
  context.drawImage(picture, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
  const blob = await toBlob(canvas, type);
  canvas.width = 0;
  canvas.height = 0;
  return { blob, width: crop.sw, height: crop.sh };
}

/**
 * The centred part of a picture that has the frame's shape. When the picture
 * already has (about) that shape the input is handed back untouched: nothing
 * is re-encoded for nothing.
 * @param {Blob} blob   a PNG or JPEG picture
 * @param {number} width  its width in pixels
 * @param {number} height its height in pixels
 * @param {{ w: number, h: number }} frame  the panel (or page) it should fill
 * @param {string} [type]  'image/jpeg' to keep a photo a photo (default PNG)
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function cropToCover(blob, width, height, frame, type = 'image/png') {
  const crop = coverCrop(width, height, frame);
  if (sameShape(crop, width, height)) return { blob, width: Number(width), height: Number(height) };
  const picture = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, { imageOrientation: 'from-image' })
    : await imageOf(blob);
  try {
    return await cut(picture, crop, type);
  } finally {
    if (typeof picture.close === 'function') picture.close();
  }
}

/**
 * The same cut, straight from pixels that are already in memory: a paste has
 * read them to guess the kind, so the file is not decoded a second time.
 * @param {ImageData} pixels
 * @param {{ w: number, h: number }} frame  the panel (or page) it should fill
 * @param {string} [type]  'image/jpeg' to keep a photo a photo (default PNG)
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function cropPixelsToCover(pixels, frame, type = 'image/png') {
  const crop = coverCrop(pixels.width, pixels.height, frame);
  const full = canvasOf(pixels.width, pixels.height);
  const context = full.getContext('2d');
  if (!context) throw new Error('That picture could not be prepared.');
  context.putImageData(pixels, 0, 0);
  try {
    if (sameShape(crop, pixels.width, pixels.height)) {
      return { blob: await toBlob(full, type), width: pixels.width, height: pixels.height };
    }
    return await cut(full, crop, type);
  } finally {
    full.width = 0;
    full.height = 0;
  }
}

/** A blob as an <img> that is ready to draw, for browsers without createImageBitmap. */
function imageOf(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That picture could not be read.'));
    };
    img.src = url;
  });
}
