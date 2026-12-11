/**
 * The fancy title, drawn (addendum 2, F5).
 *
 * A caption that carries a `fancy` field is drawn like a comic cover instead
 * of a paper box: chunky letters in a bundled comic font, a thick outside line
 * with a light line inside it, a solid stepped edge down and right, optional
 * arch, an optional banner behind the words and an optional burst behind the
 * title.
 *
 * Everything is built from the one caption field and the box it is given:
 * same input, same parts, in the editor, in the Read viewer, in the PNG, the
 * PDF and in print. Nothing here reads the clock, the network or a random
 * number, and nothing here touches the DOM or the document (only
 * `fancyFontReady()` does, once, when the font has to be loaded).
 *
 * The parts are plain Fabric objects in box coordinates: (0, 0) is the box's
 * top-left corner, and every part stays inside the box.
 */
import { FANCY_COLOURS, normalizeFancy } from './looks.js';
import { artPath } from '../sfxArt.js';

/** The family name the bundled font is loaded under. */
const FONT_NAME = 'Bangers';

/**
 * The lettering of every fancy title: the bundled Bangers (SIL Open Font
 * License, public/fonts/), then heavy system fonts in case it could not be
 * loaded, so the title still looks chunky and never falls back to a thin face.
 */
export const FANCY_FONT_FAMILY = `"${FONT_NAME}", "Arial Black", Impact, "Comic Sans MS", "DejaVu Sans", sans-serif`;

/** The bundled font, under public/, so it is served from the app's own origin. */
export const FANCY_FONT_FILE = 'fonts/Bangers-Regular.ttf';

/** Every letter width is measured at this size and scaled to the real one. */
const MEASURE_SIZE = 100;
/** A height to start from, as a share of the box (the fit loop shrinks it). */
const HEIGHT_SHARE = 0.58;
/** The title keeps this share of the box, width and height: the edge needs the rest. */
const FIT_SHARE = 0.9;
/**
 * A letter's own height, as a share of the font size, for the fit: Fabric's
 * text box is taller than the letters' caps, so the fit counts the whole box.
 */
const CAP_SHARE = 1.1;
/** The gap between letters, as a share of the size (a little negative: the font is wide). */
const TRACKING = -0.04;
/** The thick outside line's width, as a share of the size. */
const OUTER_SHARE = 0.2;
/** The light line's width, as a share of the size. */
const INNER_SHARE = 0.12;
/** One step of the solid edge, as a share of the size. */
const EXTRUDE_STEP = 0.05;
/** How many solid steps a hero, a cool and a spooky title stand on. */
const EXTRUDE_COPIES = 5;
const SPOOKY_COPIES = 3;
/** A gentle and a big arch, as shares of the words' own width. */
const ARCH_SHARE = [0, 0.05, 0.13];
/** The tallest arch, as a share of the size, so a short word cannot loop. */
const MAX_ARCH = 1.1;
/** Spooky letters ripple this many waves across the words, this deep. */
const WAVE_TURNS = 2;
const WAVE_SHARE = 0.09;
/** An empty title still shows a banner this wide, as a share of the size. */
const EMPTY_BAND = 1.6;
/** A letter whose width cannot be measured takes this share of its size. */
const FALLBACK_WIDTH = 0.62;
/** The band around the words' middle, as a share of the size (half the band). */
const BAND_HALF = 0.52;
/** The band runs this far past the words at each end, as a share of the size. */
const BAND_PAD = 0.42;
/** How far a folded end sticks out and drops, as a share of the size. */
const FOLD = 0.45;
/** Points used to draw the band's two edges. */
const BAND_STEPS = 20;
/** The fit loop: how many times a too-big title may be shrunk. */
const FIT_PASSES = 4;

/**
 * The box's own size, never zero (a caption can be made very small).
 * @param {unknown} value
 * @returns {number}
 */
function size(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 1;
}

/**
 * A caption's words as one line: fancy titles are cover lettering, never a
 * paragraph, so runs of white space become one space.
 * @param {object} object
 * @returns {string}
 */
function wordsOf(object) {
  const raw = object && typeof object.text === 'string' ? object.text : '';
  return raw.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- the font ---

/** @type {Promise<void> | null} the one load, shared by every caller */
let fontLoad = null;

/**
 * The address of the bundled font, on the app's own origin and under its base
 * path (a GitHub Pages project site is served from /<repo>/).
 * @returns {string}
 */
function fontUrl() {
  const base = typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';
  const origin = typeof location !== 'undefined' ? location.href : 'http://localhost/';
  return new URL(`${base}${FANCY_FONT_FILE}`, origin).href;
}

/**
 * Load the bundled font once. It resolves either way: if the file cannot be
 * read (offline, no FontFace), FANCY_FONT_FAMILY's system fonts draw the
 * title, so a caption is never blank and a render never waits forever.
 * @returns {Promise<void>}
 */
export function fancyFontReady() {
  if (!fontLoad) fontLoad = loadFont();
  return fontLoad;
}

/** @returns {Promise<void>} */
async function loadFont() {
  if (typeof document === 'undefined' || !document.fonts || typeof FontFace === 'undefined') return;
  try {
    const face = new FontFace(FONT_NAME, `url(${fontUrl()})`);
    await face.load();
    document.fonts.add(face);
  } catch {
    // A missing font is not an error: the system stack in FANCY_FONT_FAMILY
    // draws the title instead.
  }
}

// ------------------------------------------------------------ the letters ---

/**
 * The width of one character at MEASURE_SIZE, measured the way Fabric draws
 * it. A single character keeps its own advance; the tracking constant below
 * makes up for the kerning a whole word would get.
 * @param {object} fabric
 * @param {string} ch
 * @returns {number} page units at MEASURE_SIZE
 */
function measureChar(fabric, ch) {
  try {
    const probe = new fabric.Text(ch, {
      fontSize: MEASURE_SIZE,
      fontFamily: FANCY_FONT_FAMILY,
      fontWeight: 'bold',
    });
    const width = Number(probe.width);
    return Number.isFinite(width) && width > 0 ? width : (ch === ' ' ? 30 : MEASURE_SIZE * FALLBACK_WIDTH);
  } catch {
    return ch === ' ' ? 30 : MEASURE_SIZE * FALLBACK_WIDTH;
  }
}

/**
 * Lay the words out once, at one size: flat, on an arch or (for spooky) on a
 * ripple. Every letter knows where its middle goes and how far it leans.
 * @param {object} fabric
 * @param {string} text
 * @param {number} fontSize
 * @param {{ look: string, curve: number }} fancy
 * @returns {{ letters: object[], total: number, radius: number }}
 */
function layout(fabric, text, fontSize, fancy) {
  const chars = Array.from(text);
  const widths = chars.map((ch) => (measureChar(fabric, ch) * fontSize) / MEASURE_SIZE);
  const gap = TRACKING * fontSize;
  const total = Math.max(0, widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, chars.length - 1));
  // The arch's height: a share of the words' own width, so a long title keeps
  // the same shape as a short one, but never so tall that a short word curls.
  const sag = fancy.curve === 0
    ? 0
    : Math.min(fontSize * MAX_ARCH, total * ARCH_SHARE[fancy.curve] || 0);
  const radius = sag > 0 ? (total * total) / (8 * sag) + sag / 2 : Infinity;
  const ripple = fancy.look === 'spooky' && total > 0;
  const amplitude = ripple ? fontSize * WAVE_SHARE : 0;
  const letters = [];
  let x = -total / 2;
  for (let index = 0; index < chars.length; index += 1) {
    const width = widths[index];
    const mid = x + width / 2;
    let cx = mid;
    let cy = 0;
    let angle = 0;
    if (Number.isFinite(radius)) {
      const theta = mid / radius;
      cx = radius * Math.sin(theta);
      cy = radius * (1 - Math.cos(theta));
      angle = (theta * 180) / Math.PI;
    }
    if (ripple) {
      const phase = 2 * Math.PI * WAVE_TURNS * (mid / total + 0.5);
      cy += amplitude * Math.sin(phase);
      const slope = (amplitude * 2 * Math.PI * WAVE_TURNS * Math.cos(phase)) / total;
      angle += (Math.atan(slope) * 180) / Math.PI;
    }
    letters.push({ ch: chars[index], cx, cy, angle, w: width, h: fontSize * CAP_SHARE, size: fontSize, mid });
    x += width + gap;
  }
  return { letters, total, radius };
}

/**
 * The rectangle a turned letter covers.
 * @param {{ cx: number, cy: number, w: number, h: number, angle: number }} letter
 */
function letterBox(letter) {
  const halfW = letter.w / 2;
  const halfH = letter.h / 2;
  const rad = (letter.angle * Math.PI) / 180;
  const outX = Math.abs(Math.cos(rad)) * halfW + Math.abs(Math.sin(rad)) * halfH;
  const outY = Math.abs(Math.sin(rad)) * halfW + Math.abs(Math.cos(rad)) * halfH;
  return {
    minX: letter.cx - outX,
    maxX: letter.cx + outX,
    minY: letter.cy - outY,
    maxY: letter.cy + outY,
  };
}

/**
 * Where the words sit once the line's own spread is known: the rectangle the
 * whole title covers, edge and stepped side included, and the shift that puts
 * that rectangle in the middle of the box.
 * @param {object[]} letters
 * @param {number} edge half the outside line's width
 * @param {number} depth how far the stepped side reaches down and right
 */
function titleBox(letters, edge, depth) {
  if (letters.length === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, depth: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const letter of letters) {
    const box = letterBox(letter);
    minX = Math.min(minX, box.minX);
    maxX = Math.max(maxX, box.maxX);
    minY = Math.min(minY, box.minY);
    maxY = Math.max(maxY, box.maxY);
  }
  return {
    minX: minX - edge,
    maxX: maxX + edge + depth,
    minY: minY - edge,
    maxY: maxY + edge + depth,
  };
}

/**
 * One layer of one letter: a Fabric text at the letter's place, leaning with
 * it, with the colours and the line this layer needs.
 * @param {object} fabric
 * @param {object} letter
 * @param {object} props Fabric's own text options
 * @returns {object}
 */
function letterPart(fabric, letter, props) {
  return new fabric.Text(letter.ch, {
    left: letter.cx,
    top: letter.cy,
    originX: 'center',
    originY: 'center',
    angle: letter.angle,
    fontFamily: FANCY_FONT_FAMILY,
    fontWeight: 'bold',
    fontSize: letter.size,
    textAlign: 'center',
    strokeLineJoin: 'round',
    strokeLineCap: 'round',
    ...props,
  });
}

// ------------------------------------------------------------- the banner ---

/**
 * Points along the banner's middle line, from its left end to its right end:
 * the same arch the words stand on, so the band never cuts across them.
 * @param {number} total the words' own width
 * @param {number} radius the arch's radius, or Infinity when flat
 * @param {number} pad how far past the words the band runs
 * @returns {{ x: number, y: number }[]}
 */
function bandLine(total, radius, pad) {
  const half = total / 2 + pad;
  const points = [];
  for (let step = 0; step <= BAND_STEPS; step += 1) {
    const along = -half + (2 * half * step) / BAND_STEPS;
    if (!Number.isFinite(radius)) {
      points.push({ x: along, y: 0 });
    } else {
      const theta = along / radius;
      points.push({ x: radius * Math.sin(theta), y: radius * (1 - Math.cos(theta)) });
    }
  }
  return points;
}

/**
 * A path through the given points, closed with the line walked back.
 * @param {{ x: number, y: number }[]} points
 * @returns {string}
 */
function pathThrough(points) {
  const round = (value) => Math.round(value * 100) / 100;
  let d = `M ${round(points[0].x)} ${round(points[0].y)}`;
  for (let index = 1; index < points.length; index += 1) {
    d += ` L ${round(points[index].x)} ${round(points[index].y)}`;
  }
  return d;
}

/**
 * A closed path through points that are already in box coordinates. Fabric
 * positions a path by its own bounding box, so the box's corner is set from
 * the points themselves: the shape lands exactly where its numbers say.
 * @param {object} fabric
 * @param {{ x: number, y: number }[]} points
 * @param {object} props Fabric's own path options
 * @returns {object}
 */
function pathAt(fabric, points, props) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return new fabric.Path(`${pathThrough(points)} Z`, {
    left: Math.min(...xs),
    top: Math.min(...ys),
    originX: 'left',
    originY: 'top',
    ...props,
  });
}

/**
 * The banner behind a ribbon title: a band that follows the words' arch, its
 * line inside it and a folded end at each side. Drawn before the words.
 * @param {object} fabric
 * @param {{ total: number, radius: number, size: number, colours: object, shift: object }} spec
 *   `shift` moves the band onto the words once they have been centred.
 * @returns {object[]}
 */
function ribbonParts(fabric, spec) {
  const { total, radius, colours, shift } = spec;
  const fontSize = spec.size;
  const bandHalf = fontSize * BAND_HALF;
  const pad = fontSize * BAND_PAD;
  const fold = fontSize * FOLD;
  // The band stands on the same arch as the words, then moves with them.
  const line = bandLine(total, radius, pad).map((point) => ({
    x: point.x + shift.x,
    y: point.y + shift.y,
  }));
  const outer = line.map((point) => ({ x: point.x, y: point.y + bandHalf }));
  const inner = line.map((point) => ({ x: point.x, y: point.y - bandHalf }));
  // The band's outline: the top edge along the arch, then the bottom edge back.
  const band = [...outer, ...inner.slice().reverse()];
  // The folds sit behind the band's two ends, so the banner looks tied on.
  const left = outer[0];
  const leftInner = inner[0];
  const right = outer[outer.length - 1];
  const rightInner = inner[inner.length - 1];
  const folds = [left, leftInner, { x: left.x - fold, y: leftInner.y + fold }];
  const rightFolds = [right, rightInner, { x: right.x + fold, y: rightInner.y + fold }];
  const foldOptions = {
    fill: colours.ribbonInner,
    stroke: colours.outer,
    strokeWidth: Math.max(1, fontSize * 0.04),
    strokeLineJoin: 'round',
  };
  return [
    pathAt(fabric, folds, foldOptions),
    pathAt(fabric, rightFolds, foldOptions),
    pathAt(fabric, band, {
      fill: colours.ribbon,
      stroke: colours.ribbonInner,
      strokeWidth: Math.max(1, fontSize * 0.05),
      strokeLineJoin: 'round',
    }),
  ];
}

// --------------------------------------------------------------- the burst ---

/**
 * The burst behind a title that pops: the sound words' own star art, scaled to
 * sit just around the words and always inside the box.
 * @param {object} fabric
 * @param {{ w: number, h: number, box: object, size: number, colours: object, seed: string }} spec
 * @returns {object | null}
 */
function burstPart(fabric, spec) {
  const { w, h, box, colours } = spec;
  const wordsW = Math.max(1, box.maxX - box.minX);
  const wordsH = Math.max(1, box.maxY - box.minY);
  const burstW = Math.min(w * 0.98, Math.max(wordsW * 1.5, spec.size * 2.2));
  const burstH = Math.min(h * 0.98, Math.max(wordsH * 2.2, spec.size * 1.6));
  if (burstW < 4 || burstH < 4) return null;
  const d = artPath('burst', burstW, burstH, spec.seed);
  if (!d) return null;
  return new fabric.Path(d, {
    left: w / 2 - burstW / 2,
    top: h / 2 - burstH / 2,
    fill: colours.ribbon,
    stroke: colours.outer,
    strokeWidth: Math.max(1, spec.size * 0.05),
    strokeLineJoin: 'round',
    originX: 'left',
    originY: 'top',
  });
}

// ---------------------------------------------------------------- the title ---

/**
 * Draw a caption's fancy title into the box.
 *
 * The order is the picture's own: the burst, then the banner's folds and band,
 * then the solid edge from its deepest step back to the first, then the thick
 * outside line, then the light line and the colour inside it.
 *
 * @param {object} fabric the Fabric build in use (the app's own, or a stand-in)
 * @param {object} object the caption: its `text`, its `fancy` field, and `id`
 * @param {{ w: number, h: number }} box the caption's box, in page units
 * @returns {object[]} Fabric objects in box coordinates, drawn back to front
 */
export function buildFancyParts(fabric, object, box) {
  const w = size(box && box.w);
  const h = size(box && box.h);
  const fancy = normalizeFancy(object && object.fancy);
  const colours = FANCY_COLOURS[fancy.colours];
  const text = wordsOf(object);

  // Start with letters that fill the box's height, then shrink until the whole
  // title - its line and its stepped side - fits inside the box.
  let fontSize = h * HEIGHT_SHARE;
  let placed = layout(fabric, text, fontSize, fancy);
  let outerW = fontSize * OUTER_SHARE;
  for (let pass = 0; pass < FIT_PASSES; pass += 1) {
    const copies = fancy.look === 'ribbon' ? 0 : (fancy.look === 'spooky' ? SPOOKY_COPIES : EXTRUDE_COPIES);
    outerW = fontSize * OUTER_SHARE;
    const depth = copies * fontSize * EXTRUDE_STEP + outerW / 2;
    const measure = titleBox(placed.letters, outerW / 2, depth);
    const boxW = Math.max(1, measure.maxX - measure.minX);
    const boxH = Math.max(1, measure.maxY - measure.minY);
    const shrink = Math.min(1, (w * FIT_SHARE) / boxW, (h * FIT_SHARE) / boxH);
    if (shrink > 0.999) break;
    fontSize *= shrink;
    placed = layout(fabric, text, fontSize, fancy);
  }
  // A ribbon title also needs its banner to fit.
  if (fancy.look === 'ribbon') {
    const bandW = placed.total + 2 * fontSize * BAND_PAD + 2 * fontSize * FOLD;
    if (bandW > w * FIT_SHARE) {
      fontSize *= (w * FIT_SHARE) / bandW;
      placed = layout(fabric, text, fontSize, fancy);
      outerW = fontSize * OUTER_SHARE;
    }
  }
  outerW = Math.max(1, outerW);
  const copies = fancy.look === 'ribbon' ? 0 : (fancy.look === 'spooky' ? SPOOKY_COPIES : EXTRUDE_COPIES);
  const step = fontSize * EXTRUDE_STEP;
  const depth = copies * step + outerW / 2;
  const measure = titleBox(placed.letters, outerW / 2, depth);
  const shiftX = w / 2 - (measure.minX + measure.maxX) / 2;
  const shiftY = h / 2 - (measure.minY + measure.maxY) / 2;
  for (const letter of placed.letters) {
    letter.cx += shiftX;
    letter.cy += shiftY;
  }
  const placedBox = {
    minX: measure.minX + shiftX,
    maxX: measure.maxX + shiftX,
    minY: measure.minY + shiftY,
    maxY: measure.maxY + shiftY,
  };

  const parts = [];
  if (fancy.pop) {
    const burst = burstPart(fabric, {
      w, h, box: placedBox, size: fontSize, colours, seed: String((object && object.id) || 'fancy'),
    });
    if (burst) parts.push(burst);
  }
  if (fancy.look === 'ribbon') {
    const total = Math.max(placed.total, fontSize * EMPTY_BAND * 0.6);
    parts.push(...ribbonParts(fabric, {
      total, radius: placed.radius, size: fontSize, colours, shift: { x: shiftX, y: shiftY },
    }));
  }
  for (let copy = copies; copy >= 1; copy -= 1) {
    for (const letter of placed.letters) {
      if (letter.ch === ' ') continue;
      parts.push(letterPart(fabric, letter, {
        left: letter.cx + copy * step,
        top: letter.cy + copy * step,
        fill: colours.extrude,
        // Only the deepest step carries the outside line, so the stack of
        // steps reads as one solid edge instead of a striped one.
        stroke: copy === copies ? colours.outer : null,
        strokeWidth: copy === copies ? outerW : 0,
      }));
    }
  }
  for (const letter of placed.letters) {
    if (letter.ch === ' ') continue;
    parts.push(letterPart(fabric, letter, {
      fill: colours.outer,
      stroke: colours.outer,
      strokeWidth: outerW,
    }));
  }
  for (const letter of placed.letters) {
    if (letter.ch === ' ') continue;
    parts.push(letterPart(fabric, letter, {
      fill: colours.face,
      stroke: colours.inner,
      strokeWidth: Math.max(1, fontSize * INNER_SHARE),
      paintFirst: 'stroke',
    }));
  }
  return parts;
}
