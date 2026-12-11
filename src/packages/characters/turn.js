/**
 * How a placed character's turn is drawn: like a paper cutout.
 *
 * turnY foreshortens the width (cos), tipX foreshortens the height (cos)
 * squeezing from the FEET (the bottom edge of the box stays put), always from
 * the flat art (baseOf), never from the last turn. The group box is unchanged,
 * so the selection handles, snapping, panel order, thumbnails, the flipbook
 * place, the reader and every export keep the same rectangle and get the turn
 * for free.
 */
import { CHARACTER_TURN_LIMIT } from '../../format/motion.js';

const RAD = Math.PI / 180;

/**
 * A turn as the art draws it: a number in range, and 0 when it is absent.
 * A character turns 15 degrees a press and never past 45 either way, so a
 * hand-made file cannot fold a character away.
 * @param {unknown} value
 * @returns {number} degrees
 */
function turnAngle(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-CHARACTER_TURN_LIMIT, Math.min(CHARACTER_TURN_LIMIT, n));
}

/**
 * A character's turn as the drawing reads it.
 * @param {object} object a character object
 * @returns {{ turnY: number, tipX: number, scaleX: number, scaleY: number, skewX: number, anchorY: 'bottom' }}
 */
export function characterTurn(object) {
  const turnY = turnAngle(object && object.turnY);
  const tipX = turnAngle(object && object.tipX);
  return {
    turnY,
    tipX,
    scaleX: Math.cos(RAD * turnY),
    scaleY: Math.cos(RAD * tipX),
    // A character keeps its upright cutout shape: a turn narrows it, it never
    // leans (a lean is a sticker's look, not a person's).
    skewX: 0,
    anchorY: 'bottom',
  };
}

/**
 * A short key that changes whenever turnY, tipX, flipX or flipY changes
 * ('' when flat and unmirrored), so updateCharacter and the sprite cache see a
 * press. A press is a whole number of degrees, so the key is too.
 * @param {object} object
 * @returns {string}
 */
export function characterTurnKey(object) {
  const turn = characterTurn(object);
  const parts = [];
  const turnY = Math.round(turn.turnY);
  const tipX = Math.round(turn.tipX);
  if (turnY) parts.push(`turn${turnY}`);
  if (tipX) parts.push(`tip${tipX}`);
  if (object && object.flipX) parts.push('flipX');
  if (object && object.flipY) parts.push('flipY');
  return parts.join('|');
}

/** @param {unknown} value @param {number} fallback */
function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The art as it was made, before any turn, in the object's own box coordinates
 * (0, 0)-(w, h), so a turn is always worked out from this and never compounds
 * the last one (a second press would shrink the character away otherwise).
 * Captured on the first turn and kept on the part. A part that already holds a
 * sticker's flat art hands that one over, so the two ways of turning share one
 * base.
 *
 * The base is always taken before the parts go into their group
 * (create() turns the art and only then groups it), so it is in the box's own
 * coordinates and never in the group's centred plane.
 * @param {object} part
 * @returns {{ left: number, top: number, scaleX: number, scaleY: number, skewX: number }}
 */
function baseOf(part) {
  if (part.characterBase) return part.characterBase;
  const flat = part.stickerBase || part;
  const base = {
    left: num(flat.left, 0),
    top: num(flat.top, 0),
    scaleX: num(flat.scaleX, 1),
    scaleY: num(flat.scaleY, 1),
    skewX: num(flat.skewX, 0),
  };
  part.characterBase = base;
  return base;
}

/**
 * Turn the character's drawn art (a Fabric object inside its fixed group) in
 * place, from its remembered flat art. Returns the same part.
 *
 * The art is squeezed about the middle of the box across and about its floor
 * down, so the feet stay on the ground line and the box itself never moves.
 *
 * A box coordinate is not a part's own left/top once the art is inside a
 * group: Fabric centres a group's children, so a fixed group's parts live in a
 * plane shifted by half the box. `plane` is that shift (characters/index.js
 * reads it off the group it made), and the art is written back into it; a part
 * that is not grouped yet — a figure being drawn — passes nothing and is
 * written in box coordinates.
 * @param {object} part
 * @param {object} object
 * @param {{ x: number, y: number }} [plane] where the part's own coordinates
 *   start, in box coordinates: (w/2, h/2) inside a fixed group, (0, 0) before
 * @returns {object}
 */
export function turnCharacterPart(part, object, plane) {
  if (!part || typeof part.set !== 'function') return part;
  const base = baseOf(part);
  const turn = characterTurn(object);
  const w = Math.max(0, num(object && object.w, 0));
  const h = Math.max(0, num(object && object.h, 0));
  // The plane the part's numbers live in, so a box position can be written.
  const px = num(plane && plane.x, 0);
  const py = num(plane && plane.y, 0);
  if (!turn.turnY && !turn.tipX) {
    // Flat: an art that was never turned is left exactly as it was made.
    if (part.characterTurned !== true) return part;
    // Flat again: put the art back where it was made, from the base and not
    // from the last turn.
    part.set({
      originX: 'left',
      originY: 'top',
      left: base.left - px,
      top: base.top - py,
      scaleX: base.scaleX,
      scaleY: base.scaleY,
      skewX: base.skewX,
    });
    part.characterTurned = false;
    if (typeof part.setCoords === 'function') part.setCoords();
    return part;
  }
  part.set({
    originX: 'left',
    originY: 'top',
    // Uniform about the box's middle line and its floor: every layer of a
    // figure is compressed the same way, so the figure foreshortens as one.
    left: w / 2 + (base.left - w / 2) * turn.scaleX - px,
    top: h + (base.top - h) * turn.scaleY - py,
    scaleX: base.scaleX * turn.scaleX,
    scaleY: base.scaleY * turn.scaleY,
    skewX: base.skewX + turn.skewX,
  });
  part.characterTurned = true;
  if (typeof part.setCoords === 'function') part.setCoords();
  return part;
}
