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
 */
import { coverCrop } from '../../core/placeInPanel.js';

/** Draw a picture into a fresh canvas at its own pixels. @param {ImageBitmap|HTMLImageElement} picture */
function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

/** A canvas as a PNG blob. @param {HTMLCanvasElement} canvas @returns {Promise<Blob>} */
function toPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('That picture could not be prepared.'));
    }, 'image/png');
  });
}

/**
 * The centred part of a picture that has the frame's shape, as a PNG.
 * When the picture already has (about) that shape the input is handed back
 * untouched: nothing is re-encoded for nothing.
 * @param {Blob} blob   a PNG or JPEG picture
 * @param {number} width  its width in pixels
 * @param {number} height its height in pixels
 * @param {{ w: number, h: number }} frame  the panel (or page) it should fill
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function cropToCover(blob, width, height, frame) {
  const crop = coverCrop(width, height, frame);
  const same = crop.sw >= Number(width) - 1 && crop.sh >= Number(height) - 1;
  if (same) return { blob, width: Number(width), height: Number(height) };
  const picture = typeof createImageBitmap === 'function'
    ? await createImageBitmap(blob, { imageOrientation: 'from-image' })
    : await imageOf(blob);
  const canvas = canvasOf(crop.sw, crop.sh);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('That picture could not be prepared.');
  context.drawImage(picture, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
  if (typeof picture.close === 'function') picture.close();
  return { blob: await toPng(canvas), width: crop.sw, height: crop.sh };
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
