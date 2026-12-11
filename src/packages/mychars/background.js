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
 * How close to the page's colour a kept pixel must be to count as the pale
 * rim the fill could not reach (0..441, the RGB distance). The wand's own
 * tolerance is 40, so this is the band just outside it: the soft edge of the
 * page, about a quarter of the way from white to a mid grey.
 */
export const FRINGE_DISTANCE = 110;
/** How many steps each colour channel is cut into when the border is read. */
export const QUANT_LEVELS = 16;
/** A border colour group holding this share of the border is "dominant". */
export const DOMINANT_SHARE = 0.1;
/** The most border colours a fill may start from. */
export const MAX_DOMINANT = 3;
/** How many of the four edges a background colour must reach. */
export const EDGE_REACH = 3;
/** How many of the four corners a background colour must own, instead. */
export const CORNER_REACH = 2;

/** One bit per edge of the picture, so a group's edges fit in a byte. */
const TOP = 1;
const BOTTOM = 2;
const LEFT = 4;
const RIGHT = 8;

/**
 * The three strengths of the wand, as the colour distance a fill accepts.
 * `normal` is the old default, so a picture cleaned up before this choice
 * existed looks exactly the same afterwards; `little` and `lot` sit either
 * side of it for a child whose picture came off too much or not enough.
 */
export const WAND_STRENGTHS = { little: 20, normal: DEFAULT_TOLERANCE, lot: 70 };

/** What each strength is called on screen, in plain words. */
export const WAND_LABELS = { little: 'a little', normal: 'normal', lot: 'a lot' };

/** The wand's strengths in the order they are offered. */
export const WAND_ORDER = ['little', 'normal', 'lot'];

/** How many taps the undo of the tap-to-remove can take back. */
export const MAX_TAPS = 20;

/** The messages the wand gives a child when it cannot do a good job. */
export const NO_BACKGROUND_MESSAGE = 'The background could not come off that picture. Try a plain white background, or switch the wand off.';
export const PHOTO_MESSAGE = 'That looks like a photo. Switching the wand off may look better.';

/**
 * Is this pixel already see-through? Its colour then means nothing (often
 * 0,0,0), so it must never be compared with anything.
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} i pixel index
 */
function isClear(data, i) {
  return data[i * 4 + 3] <= TRIM_ALPHA;
}

/**
 * The colours the border is mostly made of: every opaque border pixel is
 * cut to QUANT_LEVELS steps per channel. A group is a plain background only
 * when it holds at least DOMINANT_SHARE of the opaque border *and* reaches
 * EDGE_REACH of the four edges or CORNER_REACH of the four corners, which a
 * colour that merely runs along one edge (a character standing on the bottom
 * of the picture) never does. The biggest such groups come first, at most
 * MAX_DOMINANT of them.
 * @param {Uint8ClampedArray | Uint8Array} data
 * @param {number} w
 * @param {number} h
 * @returns {{ dominant: { r: number, g: number, b: number }[], groups: number }}
 *   `groups` counts every border colour, so a busy border (a photo) is
 *   visible even when no group is plain enough to fill from
 */
export function borderColours(data, w, h) {
  const size = QUANT_LEVELS ** 3;
  const counts = new Int32Array(size);
  const edges = new Uint8Array(size);
  const corners = new Uint8Array(size);
  let border = 0;
  /** The colour group of one pixel, or -1 when it has no colour to speak of. */
  const groupAt = (i) => {
    if (isClear(data, i)) return -1;
    const at = i * 4;
    return ((data[at] >> 4) << 8) | ((data[at + 1] >> 4) << 4) | (data[at + 2] >> 4);
  };
  /** Count one border pixel, and the edges it stands on. */
  const add = (x, y) => {
    const key = groupAt(y * w + x);
    if (key < 0) return;
    border++;
    counts[key]++;
    let mask = 0;
    if (y === 0) mask |= TOP;
    if (y === h - 1) mask |= BOTTOM;
    if (x === 0) mask |= LEFT;
    if (x === w - 1) mask |= RIGHT;
    edges[key] |= mask;
  };
  for (let x = 0; x < w; x++) {
    add(x, 0);
    if (h > 1) add(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    add(0, y);
    if (w > 1) add(w - 1, y);
  }
  // The corners are read on their own, so a corner pixel counts once per
  // corner it fills rather than once per edge it happens to lie on.
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) {
    const key = groupAt(y * w + x);
    if (key >= 0) corners[key]++;
  }
  if (border === 0) return { dominant: [], groups: 0 };
  const need = border * DOMINANT_SHARE;
  let groups = 0;
  const qualifying = [];
  for (let key = 0; key < size; key++) {
    if (counts[key] === 0) continue;
    groups++;
    if (counts[key] < need) continue;
    if (edgeCount(edges[key]) < EDGE_REACH && corners[key] < CORNER_REACH) continue;
    qualifying.push({ key, count: counts[key] });
  }
  qualifying.sort((a, b) => b.count - a.count);
  const dominant = qualifying.slice(0, MAX_DOMINANT).map(({ key }) => ({
    // The middle of the step, so every colour inside it is close to it.
    r: ((key >> 8) & 15) * 16 + 8,
    g: ((key >> 4) & 15) * 16 + 8,
    b: (key & 15) * 16 + 8,
  }));
  return { dominant, groups };
}

/** How many of the four edges this mask covers. */
function edgeCount(mask) {
  return (mask & TOP ? 1 : 0) + (mask & BOTTOM ? 1 : 0) + (mask & LEFT ? 1 : 0) + (mask & RIGHT ? 1 : 0);
}

/**
 * Cut the plain background away from a picture.
 *
 * The border is read first: only a colour the border is mostly made of may
 * start a fill, so a character that runs off the edge of the picture (and so
 * owns a few border pixels) is not mistaken for background and eaten.
 *
 * A fill then spreads through the pixels within `tolerance` of the colour it
 * started from. See-through pixels have no meaningful colour, so a fill
 * passes through them without comparing anything, and an opaque pixel is
 * never removed for matching the RGB of a see-through one: that is how a
 * PNG with its background already cut out keeps its black outline.
 *
 * A filled pixel that touches a kept pixel gets alpha 128 instead of 0,
 * which softens the jagged edge a plain flood fill leaves behind.
 *
 * One more pixel comes off after that: a kept pixel that touches a filled
 * one is the pale rim of the page the fill could not reach (the soft
 * anti-aliased edge of the picture sits just outside the tolerance). Its
 * colour is left alone and only its alpha drops to 0, so no outline is
 * painted and nothing is invented. Exactly one pixel deep: a second pass
 * would start eating a thin black outline that the fill already reached.
 * `trimEdge: false` gives the picture back exactly as the fill left it.
 *
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @param {{ tolerance?: number, trimEdge?: boolean }} [options] `trimEdge`
 *   (on unless it is false) also takes the 1-px pale rim off a cut-out
 * @returns {{ width: number, height: number, filled: number, total: number,
 *   transparent: number, groups: number, dominant: number, trimmed: number }}
 *   how many opaque pixels the fill took (`filled`), out of `total`;
 *   `transparent` counts the pixels that were already see-through;
 *   `trimmed` counts the pale rim pixels that went see-through after it;
 *   `groups`/`dominant` describe the border colours it had to choose from
 */
export function removeBackground(data, width, height, { tolerance = DEFAULT_TOLERANCE, trimEdge = true } = {}) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  const empty = { width: 0, height: 0, filled: 0, total: 0, transparent: 0, groups: 0, dominant: 0, trimmed: 0 };
  if (!data || !(w > 0) || !(h > 0)) return empty;
  const total = w * h;
  if (data.length < total * 4) throw new Error('The picture data is smaller than its size.');
  const limit = Math.max(0, Number(tolerance) || 0) ** 2;

  let transparent = 0;
  for (let i = 0; i < total; i++) if (isClear(data, i)) transparent++;

  const { dominant, groups } = borderColours(data, w, h);

  /** 1 when the flood fill took this pixel. */
  const filled = new Uint8Array(total);
  /** Indexes waiting to be looked at; every index goes in at most once. */
  const queue = new Int32Array(total);

  /** Fill through one colour, starting at one opaque border pixel. */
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
    /** Mark a neighbour as filled: see-through space, or a close colour. */
    function visit(n) {
      if (filled[n]) return;
      const at = n * 4;
      if (data[at + 3] <= TRIM_ALPHA) {
        // Nothing to compare: the fill just passes through.
        filled[n] = 1;
        queue[tail++] = n;
        return;
      }
      const dr = data[at] - r0;
      const dg = data[at + 1] - g0;
      const db = data[at + 2] - b0;
      if (dr * dr + dg * dg + db * db > limit) return;
      filled[n] = 1;
      queue[tail++] = n;
    }
  }

  /** Is this opaque border pixel close to a colour the border is mostly made of? */
  function startsFill(i) {
    if (isClear(data, i)) return false; // no colour: it joins as passing space only
    const at = i * 4;
    return dominant.some((colour) => {
      const dr = data[at] - colour.r;
      const dg = data[at + 1] - colour.g;
      const db = data[at + 2] - colour.b;
      return dr * dr + dg * dg + db * db <= limit;
    });
  }

  for (let x = 0; x < w; x++) {
    const top = x;
    if (startsFill(top)) flood(top);
    if (h > 1) {
      const bottom = (h - 1) * w + x;
      if (startsFill(bottom)) flood(bottom);
    }
  }
  for (let y = 0; y < h; y++) {
    const left = y * w;
    if (startsFill(left)) flood(left);
    if (w > 1) {
      const right = y * w + w - 1;
      if (startsFill(right)) flood(right);
    }
  }

  // Now the alphas: 0 inside the background, 128 on its edge. A pixel that
  // was already see-through is left exactly as it is, so no grey halo appears.
  let removed = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!filled[i]) continue;
      const at = i * 4;
      if (data[at + 3] <= TRIM_ALPHA) continue;
      data[at + 3] = edge(x, y) ? SOFT_ALPHA : 0;
      removed++;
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

  // The pale rim: a kept pixel that sits between the background and the
  // picture is the page's soft edge the fill could not reach. Its colour stays
  // and only its alpha goes, one pixel deep, so nothing is painted and the
  // picture's own outline - the dark pixel behind the rim - is left where it
  // is. A pale pixel that the background surrounds on every side is part of
  // the picture (a highlight, a white eye), not the page, and is left alone.
  let trimmed = 0;
  if (trimEdge && removed > 0) {
    const limit2 = FRINGE_DISTANCE ** 2;
    /** Is this pixel close to a colour the page is made of? */
    const paleAt = (at) => dominant.some((colour) => {
      const dr = data[at] - colour.r;
      const dg = data[at + 1] - colour.g;
      const db = data[at + 2] - colour.b;
      return dr * dr + dg * dg + db * db <= limit2;
    });
    const pale = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      if (filled[i]) continue;
      const at = i * 4;
      if (data[at + 3] <= TRIM_ALPHA) continue;
      if (paleAt(at)) pale[i] = 1;
    }
    /** What this pixel touches: the page (filled), the picture, or both. */
    const beside = (x, y) => {
      let page = false;
      let picture = false;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || (dx === 0 && dy === 0)) continue;
          const n = ny * w + nx;
          if (filled[n]) page = true;
          else if (data[n * 4 + 3] > TRIM_ALPHA && !pale[n]) picture = true;
        }
      }
      return page && picture;
    };
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (!pale[i] || !beside(x, y)) continue;
        data[i * 4 + 3] = 0;
        trimmed++;
      }
    }
  }

  return { width: w, height: h, filled: removed, total, transparent, groups, dominant: dominant.length, trimmed };
}

/**
 * What to tell a child about a background removal, or null when it went well.
 *
 * Two cases are worth words: the border is too busy for a plain background to
 * exist (which is what a photo looks like, and the wand does more harm than
 * good there), or nothing came off and nothing could (no plain background to
 * take). A picture that already had a see-through background is neither: the
 * wand has nothing to cut and has not hurt anything.
 * @param {{ filled: number, total: number, transparent: number, groups: number, dominant: number }} result
 * @param {{ x: number, y: number, w: number, h: number } | null} box the
 *   box trimTransparent() found, or null when nothing is left
 * @returns {string | null}
 */
export function backgroundProblem(result, box) {
  if (!result || !(result.total > 0)) return null;
  // Counted over every border colour, so a noisy border is caught even when
  // the wand could not start a fill at all: no plain colour at all, or more
  // colours than a plain background ever has.
  const busy = result.groups > MAX_DOMINANT || result.dominant === 0;
  const lostMost = result.filled === 0 || result.filled / result.total > 0.6;
  if (busy && result.transparent === 0 && lostMost) return PHOTO_MESSAGE;
  if (!box) return NO_BACKGROUND_MESSAGE; // everything went away
  // Nothing came off, and the picture was not already see-through either.
  if (result.filled === 0 && result.transparent === 0) return NO_BACKGROUND_MESSAGE;
  return null;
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

/**
 * Take away the patch of colour a child tapped, and nothing else.
 *
 * The wand reads the border and can only guess; a child knows what is
 * background, so a tap is the way to clear the bit that was left behind.
 * Everything within `tolerance` of the colour under the finger goes
 * see-through, and the fill stops at the character's outline on its own.
 *
 * The picture handed in is never changed: a new array comes back, so the
 * caller can keep the old one and give it back on Undo. See tapHistory().
 *
 * @param {Uint8ClampedArray | Uint8Array} data RGBA bytes, 4 per pixel
 * @param {number} width
 * @param {number} height
 * @param {number} x the pixel tapped
 * @param {number} y
 * @param {{ tolerance?: number }} [options]
 * @returns {{ data: Uint8ClampedArray, changed: number }} the new picture, and
 *   how many pixels it cleared; a tap on a pixel that is already see-through,
 *   or off the picture, changes nothing
 */
export function tapRemove(data, width, height, x, y, { tolerance = DEFAULT_TOLERANCE } = {}) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  const total = w * h;
  if (!data || !(w > 0) || !(h > 0)) return { data: new Uint8ClampedArray(0), changed: 0 };
  if (data.length < total * 4) throw new Error('The picture data is smaller than its size.');
  const out = new Uint8ClampedArray(data);

  const at = Math.floor(Number(x));
  const down = Math.floor(Number(y));
  if (!(at >= 0) || !(at < w) || !(down >= 0) || !(down < h)) return { data: out, changed: 0 };
  const start = down * w + at;
  // A tap on the empty part of the picture has nothing to take away, and its
  // colour (often 0,0,0) would eat the character's black outline.
  if (out[start * 4 + 3] <= TRIM_ALPHA) return { data: out, changed: 0 };

  const r0 = out[start * 4];
  const g0 = out[start * 4 + 1];
  const b0 = out[start * 4 + 2];
  const limit = Math.max(0, Number(tolerance) || 0) ** 2;
  /** 1 once a pixel has been looked at, so each one is queued at most once. */
  const seen = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  let changed = 0;
  seen[start] = 1;
  queue[tail++] = start;

  /** Take a neighbour in, if it is the colour the tap started on. */
  const visit = (n) => {
    if (seen[n]) return;
    const p = n * 4;
    if (out[p + 3] <= TRIM_ALPHA) {
      // See-through space has no colour to compare: the fill just crosses it,
      // the way removeBackground() does, so a patch split by an earlier cut
      // is cleared in one tap.
      seen[n] = 1;
      queue[tail++] = n;
      return;
    }
    const dr = out[p] - r0;
    const dg = out[p + 1] - g0;
    const db = out[p + 2] - b0;
    if (dr * dr + dg * dg + db * db > limit) return;
    seen[n] = 1;
    queue[tail++] = n;
  };

  while (head < tail) {
    const i = queue[head++];
    const p = i * 4;
    if (out[p + 3] > TRIM_ALPHA) {
      out[p + 3] = 0;
      changed++;
    }
    const px = i % w;
    if (px > 0) visit(i - 1);
    if (px < w - 1) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i + w < total) visit(i + w);
  }

  return { data: out, changed };
}

/**
 * The undo of tap-to-remove: the pictures as they were before the last taps.
 *
 * Only the arrays themselves are kept, never a copy of them, so a tap costs
 * nothing beyond the new picture it already made. The oldest tap falls off
 * once MAX_TAPS are held: a child tapping away at a big photo would otherwise
 * hold every one of them in memory.
 *
 * @param {number} [max] how many taps to remember (MAX_TAPS by default)
 * @returns {{ push(data: Uint8ClampedArray): void,
 *   undo(): Uint8ClampedArray | null, size: number }}
 */
export function tapHistory(max = MAX_TAPS) {
  const keep = Math.max(1, Math.floor(Number(max)) || MAX_TAPS);
  const kept = [];
  return {
    /** Remember the picture as it was before a tap. */
    push(data) {
      if (!data) return;
      kept.push(data);
      if (kept.length > keep) kept.shift();
    },
    /** The picture to go back to, or null when there is no tap to undo. */
    undo() {
      return kept.length ? kept.pop() : null;
    },
    /** How many taps can be undone. */
    get size() {
      return kept.length;
    },
  };
}
