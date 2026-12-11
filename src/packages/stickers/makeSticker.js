/**
 * ⭐ Bring in my sticker: turning a picture a child made in ChatGPT into a
 * sticker the comic can show.
 *
 * ChatGPT draws one thing on a plain white square. This file does what a
 * sticker needs and a picture does not: it cuts the white away with the same
 * wand My stuff uses (a fill from the picture's edges only, so white inside the
 * drawing survives), crops to the shape, shrinks it to sticker size and paints
 * a white edge under it, so the sticker reads on any background of the comic.
 * A picture that already has see-through pixels is used as it is.
 * The location data a picture may carry is taken out before the bytes are
 * handed back, because nothing here is ever stored with it.
 *
 * The pixel work is pure (plain RGBA arrays), so it is unit-tested in a node
 * environment; only decoding a picked file and encoding the PNG need a canvas,
 * and that part is one function each.
 */
import { TRIM_ALPHA, removeBackground, trimTransparent } from '../mychars/background.js';
import { checkPictureFile, checkPictureBytes } from '../images/files.js';
import { stripLocationFromBlob } from '../../core/stripLocation.js';

/**
 * The longest side of a finished sticker's picture, in pixels. The picture is
 * kept at twice the size it is drawn at, so it stays sharp on a big page and on
 * a phone at once; the page size is PLACED_SIDE, in page units.
 */
export const STICKER_SIDE = 400;
/** The longest side a sticker takes on the page, in page units. */
export const PLACED_SIDE = 200;
/** How wide the white sticker edge is, in pixels of the finished sticker. */
export const OUTLINE = 12;
/** The see-through margin around the white edge, so it is never cut off. */
export const MARGIN = 8;
/** The longest side the shape itself keeps, after the edge and margin. */
export const CONTENT_SIDE = STICKER_SIDE - 2 * (OUTLINE + MARGIN);

/** Said when the wand took the whole picture away, so there is no sticker. */
export const NOTHING_LEFT = 'Nothing was left of that picture to make a sticker. Try one with the thing on a plain white background.';

/** Said when the browser cannot read or write the picture at all. */
export const UNREADABLE = 'That picture could not be read. Please try another one.';

/**
 * A picture cut down to a new size by averaging the pixels each new pixel
 * covers, with the colours weighted by their alpha so a see-through edge does
 * not turn dark. Kept iterative on purpose: a 1600 px picture must not put a
 * deep stack on the old laptop.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width the picture's width
 * @param {number} height
 * @param {{ x: number, y: number, w: number, h: number }} box the part to keep
 * @param {number} outW
 * @param {number} outH
 * @returns {Uint8ClampedArray}
 */
export function resizePixels(data, width, height, box, outW, outH) {
  const out = new Uint8ClampedArray(outW * outH * 4);
  const xScale = box.w / outW;
  const yScale = box.h / outH;
  for (let y = 0; y < outH; y += 1) {
    const firstY = box.y + Math.floor(y * yScale);
    const lastY = Math.min(box.y + box.h, box.y + Math.max(Math.floor(y * yScale) + 1, Math.floor((y + 1) * yScale)));
    for (let x = 0; x < outW; x += 1) {
      const firstX = box.x + Math.floor(x * xScale);
      const lastX = Math.min(box.x + box.w, box.x + Math.max(Math.floor(x * xScale) + 1, Math.floor((x + 1) * xScale)));
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let seen = 0;
      for (let sy = firstY; sy < lastY; sy += 1) {
        for (let sx = firstX; sx < lastX; sx += 1) {
          const at = (sy * width + sx) * 4;
          const a = data[at + 3];
          red += data[at] * a;
          green += data[at + 1] * a;
          blue += data[at + 2] * a;
          alpha += a;
          seen += 1;
        }
      }
      if (alpha === 0 || seen === 0) continue;
      const to = (y * outW + x) * 4;
      out[to] = Math.round(red / alpha);
      out[to + 1] = Math.round(green / alpha);
      out[to + 2] = Math.round(blue / alpha);
      out[to + 3] = Math.round(alpha / seen);
    }
  }
  return out;
}

/**
 * Does this picture already have see-through pixels of its own? Then the white
 * cutting is skipped: the picture's own holes are its background.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} w
 * @param {number} h
 * @returns {boolean}
 */
export function hasSeeThrough(data, w, h) {
  const total = w * h;
  for (let i = 0; i < total; i += 1) {
    if (data[i * 4 + 3] <= TRIM_ALPHA) return true;
  }
  return false;
}

/**
 * Grow a mask by one pixel in every direction (a square step, so the white
 * edge keeps the sticker's own shape and its corners).
 * @param {Uint8Array} mask 1 where there is something
 * @param {number} w
 * @param {number} h
 * @returns {Uint8Array}
 */
function growMask(mask, w, h) {
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      if (!mask[row + x]) continue;
      const fromY = Math.max(0, y - 1);
      const toY = Math.min(h - 1, y + 1);
      const fromX = Math.max(0, x - 1);
      const toX = Math.min(w - 1, x + 1);
      for (let ny = fromY; ny <= toY; ny += 1) {
        for (let nx = fromX; nx <= toX; nx += 1) out[ny * w + nx] = 1;
      }
    }
  }
  return out;
}

/**
 * The sticker itself, from a picture's pixels: white cut away, cropped to the
 * shape, shrunk so its longest side is CONTENT_SIDE, then a white edge of
 * OUTLINE pixels and a see-through margin of MARGIN around it. The finished
 * longest side is exactly STICKER_SIDE.
 *
 * The white edge is painted under the picture and the picture is mixed onto
 * it, so a soft edge pixel keeps its colour instead of leaving a hard step.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @returns {{ data: Uint8ClampedArray, width: number, height: number }}
 * @throws {Error} NOTHING_LEFT when there is nothing but background, UNREADABLE
 *   when the pixels cannot be read at all
 */
export function stickerPixels(data, width, height) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!data || !(w > 0) || !(h > 0) || typeof data.length !== 'number' || data.length < w * h * 4) {
    throw new Error(UNREADABLE);
  }
  // The wand writes into its array, so it gets a copy and the caller's pixels
  // stay as they were.
  const work = new Uint8ClampedArray(data.slice(0, w * h * 4));
  // A picture whose background is already see-through needs no cutting: its own
  // holes are the background, and keying white on top of them would eat white
  // eyes, teeth and highlights instead.
  if (!hasSeeThrough(work, w, h)) removeBackground(work, w, h, { trimEdge: false });
  const box = trimTransparent(work, w, h);
  if (!box) throw new Error(NOTHING_LEFT);

  const scale = CONTENT_SIDE / Math.max(box.w, box.h);
  const contentW = Math.max(1, Math.round(box.w * scale));
  const contentH = Math.max(1, Math.round(box.h * scale));
  const content = resizePixels(work, w, h, box, contentW, contentH);

  const pad = OUTLINE + MARGIN;
  const outW = contentW + pad * 2;
  const outH = contentH + pad * 2;
  const out = new Uint8ClampedArray(outW * outH * 4);

  let mask = new Uint8Array(outW * outH);
  for (let y = 0; y < contentH; y += 1) {
    for (let x = 0; x < contentW; x += 1) {
      if (content[(y * contentW + x) * 4 + 3] > TRIM_ALPHA) mask[(y + pad) * outW + x + pad] = 1;
    }
  }
  for (let step = 0; step < OUTLINE; step += 1) mask = growMask(mask, outW, outH);

  // The white edge first, so everything under the picture is opaque white.
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue;
    const at = i * 4;
    out[at] = 255;
    out[at + 1] = 255;
    out[at + 2] = 255;
    out[at + 3] = 255;
  }
  // Then the picture, mixed onto that white: an opaque pixel replaces it, a
  // soft one keeps its colour and fades into it.
  for (let y = 0; y < contentH; y += 1) {
    for (let x = 0; x < contentW; x += 1) {
      const from = (y * contentW + x) * 4;
      const a = content[from + 3];
      if (a === 0) continue;
      const to = ((y + pad) * outW + x + pad) * 4;
      const keep = 255 - a;
      out[to] = Math.round((content[from] * a + 255 * keep) / 255);
      out[to + 1] = Math.round((content[from + 1] * a + 255 * keep) / 255);
      out[to + 2] = Math.round((content[from + 2] * a + 255 * keep) / 255);
      out[to + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * A blob decoded to its pixels. createImageBitmap is the quick way; an <img>
 * is the older browser's way, and both leave the pixels upright.
 * @param {Blob} blob
 * @returns {Promise<{ data: Uint8ClampedArray, width: number, height: number }>}
 */
async function decodePixels(blob) {
  /** @type {ImageBitmap | HTMLImageElement} */
  let source;
  if (typeof createImageBitmap === 'function') {
    try {
      source = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (e) {
      console.warn('Could not decode the picture with its orientation:', e);
      source = await createImageBitmap(blob);
    }
  } else {
    const url = URL.createObjectURL(blob);
    try {
      const img = document.createElement('img');
      img.src = url;
      if (typeof img.decode === 'function') await img.decode();
      else await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; });
      source = img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  try {
    const width = source.width || source.naturalWidth || 0;
    const height = source.height || source.naturalHeight || 0;
    if (!(width > 0) || !(height > 0)) throw new Error(UNREADABLE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('This browser cannot show pictures.');
    context.drawImage(source, 0, 0);
    const image = context.getImageData(0, 0, width, height);
    canvas.width = 0;
    canvas.height = 0;
    return { data: image.data, width: image.width, height: image.height };
  } finally {
    if (typeof source.close === 'function') source.close();
  }
}

/**
 * Pixels encoded as a PNG a comic can store.
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Blob>}
 */
function encodePng(data, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot show pictures.');
  context.putImageData(new ImageData(data, width, height), 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('The sticker could not be saved. Please try again.'));
    }, 'image/png');
  });
}

/**
 * Turn a picture a child made in ChatGPT into a sticker.
 * @param {Blob} blob the saved picture (PNG or JPEG, under the app's size cap)
 * @returns {Promise<{ blob: Blob, width: number, height: number }>} a PNG with a
 *   see-through background, a white edge and no location data, at most
 *   STICKER_SIDE on its longest side
 * @throws {Error} with a line written for a child: the file is too big or not
 *   a picture, the picture could not be read, or nothing was left of it
 */
export async function makeStickerFromPicture(blob) {
  // The file's own limits first, from its size and name alone so no byte is
  // read for them: an empty file, one over the cap every other picked picture
  // has, or one whose name and type are no picture at all.
  const check = checkPictureFile(blob);
  if (!check.ok) throw new Error(check.message);
  // Then the picture itself, in ONE read of its head: that same read answers
  // both of the remaining checks - the real type (a file named .png that is
  // really a JPEG is refused) and the limit on the picture's own size, so a
  // 9000 px photo is refused here rather than decoded and filling the memory
  // of the old laptop. Its wording is the app's own friendly line, and the
  // head is not asked for a second time: one answer, used twice.
  const bytes = await checkPictureBytes(blob);
  if (!bytes.ok) throw new Error(bytes.message);
  const image = await decodePixels(blob);
  const made = stickerPixels(image.data, image.width, image.height);
  const png = await encodePng(made.data, made.width, made.height);
  // Nothing is stored before the place data is out.
  const clean = await stripLocationFromBlob(png);
  return { blob: clean, width: made.width, height: made.height };
}
