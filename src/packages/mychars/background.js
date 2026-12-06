/**
 * Plain RGBA array helpers for pictures a child brings from anywhere: an AI
 * tool, a photo of a drawing on paper, or the app itself.
 *
 * No DOM and no Fabric here, so the rules are unit-tested in a node
 * environment. Every loop is iterative over a typed array: a 1600 x 1600
 * picture (the format's cap) must not overflow the little stack of the old
 * laptop, so there is no recursion.
 */

/** The largest RGB distance that still counts as the background (0..441). */
export const DEFAULT_TOLERANCE = 40;
/** A pixel counts as "there" for trimming when its alpha is above this. */
export const TRIM_ALPHA = 16;
/** The alpha a background pixel keeps when it touches the character. */
export const SOFT_ALPHA = 128;

/**
 * Cut the plain background away from a picture.
 *
 * Every border pixel starts a flood fill through the pixels that are within
 * `tolerance` (Euclidean RGB distance) of the colour that pixel started
 * with. Filled pixels become transparent. A filled pixel that touches a kept
 * pixel gets alpha 128 instead of 0, which softens the jagged edge a plain
 * flood fill leaves behind.
 *
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @param {{ tolerance?: number }} [options]
 * @returns {{ width: number, height: number }} the size it worked on
 */
export function removeBackground(data, width, height, { tolerance = DEFAULT_TOLERANCE } = {}) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!data || !(w > 0) || !(h > 0)) return { width: 0, height: 0 };
  const total = w * h;
  if (data.length < total * 4) throw new Error('The picture data is smaller than its size.');
  const limit = Math.max(0, Number(tolerance) || 0) ** 2;

  /** 1 when the flood fill took this pixel. */
  const filled = new Uint8Array(total);
  /** Indexes waiting to be looked at; every index goes in at most once. */
  const queue = new Int32Array(total);

  /** Fill through one colour, starting at one border pixel. */
  function flood(start) {
    if (filled[start]) return;
    const first = start * 4;
    const r0 = data[first];
    const g0 = data[first + 1];
    const b0 = data[first + 2];
    let head = 0;
    let tail = 0;
    filled[start] = 1;
    queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i + w < total) visit(i + w);
    }
    /** Mark a neighbour as filled when its colour is close enough. */
    function visit(n) {
      if (filled[n]) return;
      const at = n * 4;
      const dr = data[at] - r0;
      const dg = data[at + 1] - g0;
      const db = data[at + 2] - b0;
      if (dr * dr + dg * dg + db * db > limit) return;
      filled[n] = 1;
      queue[tail++] = n;
    }
  }

  for (let x = 0; x < w; x++) {
    flood(x);
    if (h > 1) flood((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    flood(y * w);
    if (w > 1) flood(y * w + w - 1);
  }

  // Now the alphas: 0 inside the background, 128 on its edge. A pixel that
  // was already see-through stays at 0, so no grey halo appears.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!filled[i]) continue;
      const at = i * 4;
      data[at + 3] = edge(x, y) && data[at + 3] > 0 ? SOFT_ALPHA : 0;
    }
  }
  /** Does this filled pixel touch a pixel the character keeps? */
  function edge(x, y) {
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= h) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
        if (!filled[ny * w + nx]) return true;
      }
    }
    return false;
  }

  return { width: w, height: h };
}

/**
 * The smallest box that holds every pixel with alpha above TRIM_ALPHA, so the
 * character is cropped to itself and its feet sit on the ground when it is
 * placed.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @returns {{ x: number, y: number, w: number, h: number } | null} null when
 *   every pixel is see-through
 */
export function trimTransparent(data, width, height) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!data || !(w > 0) || !(h > 0)) return null;
  if (data.length < w * h * 4) throw new Error('The picture data is smaller than its size.');
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (data[(row + x) * 4 + 3] <= TRIM_ALPHA) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}
