/**
 * Drawing a flipbook frame with plain Canvas 2D (no Fabric.js).
 *
 * The studio's stage, the viewer, the GIF export and the still picture on the
 * page all draw frames through these functions, so a frame looks the same
 * everywhere. Points are whole numbers on the fixed STAGE (1000 x 750); `fit`
 * says where that stage sits inside the canvas being drawn on.
 *
 * Every frame is drawn straight from its strokes: no frame pictures are kept
 * in memory (plan section 7).
 */
import { STAGE } from '../../format/flipbook.js';

/** The light blue of the previous frame's ghost (plan section 5.1). */
export const GHOST_COLOR = '#64b5f6';
/** How faint the ghost is: about 30% (plan section 5.1). */
export const GHOST_ALPHA = 0.3;

/**
 * Fit the 4:3 stage inside a box without stretching it: the stage keeps its
 * shape, is as large as the box allows, and is centred (letterboxed), so a
 * box of any shape gets bars on the long side.
 * @param {number} boxW
 * @param {number} boxH
 * @returns {{ x: number, y: number, scale: number, width: number, height: number }}
 */
export function fitStage(boxW, boxH) {
  const scale = Math.min(boxW / STAGE.width, boxH / STAGE.height);
  const width = STAGE.width * scale;
  const height = STAGE.height * scale;
  return { x: (boxW - width) / 2, y: (boxH - height) / 2, scale, width, height };
}

/**
 * Draw one frame into a canvas context, clipped at the stage edge.
 *
 * `color` overrides every stroke's own colour (the ghost), `alpha` fades the
 * whole drawing, and `paper` paints a background first, which the GIF needs.
 * Without `paper` the bars beside the stage stay see-through.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object | null} frame `{ strokes: [{ color, width, points }] }`
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 * @param {{ color?: string | null, alpha?: number, paper?: string | null }} [options]
 */
export function drawFrame(ctx, frame, fit, { color = null, alpha = 1, paper = null } = {}) {
  ctx.save();
  if (paper) {
    ctx.fillStyle = paper;
    ctx.fillRect(fit.x, fit.y, fit.width, fit.height);
  }
  ctx.beginPath();
  ctx.rect(fit.x, fit.y, fit.width, fit.height);
  ctx.clip();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const strokes = frame && Array.isArray(frame.strokes) ? frame.strokes : [];
  for (const stroke of strokes) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 2) continue;
    const pts = stroke.points;
    const lineWidth = Math.max(0.5, (Number(stroke.width) || 1) * fit.scale);
    const ink = color || stroke.color || '#000000';
    ctx.lineWidth = lineWidth;
    if (pts.length === 2) {
      // A single pair is a dot: a filled circle with the stroke's width as its diameter.
      ctx.beginPath();
      ctx.arc(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale, lineWidth / 2, 0, 2 * Math.PI);
      ctx.fillStyle = ink;
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(fit.x + pts[0] * fit.scale, fit.y + pts[1] * fit.scale);
    for (let i = 2; i + 1 < pts.length; i += 2) {
      ctx.lineTo(fit.x + pts[i] * fit.scale, fit.y + pts[i + 1] * fit.scale);
    }
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Draw the previous frame faintly and blue, to guide the next drawing.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object | null} frame
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 */
export function drawGhost(ctx, frame, fit) {
  drawFrame(ctx, frame, fit, { color: GHOST_COLOR, alpha: GHOST_ALPHA });
}

/**
 * How big to draw a still picture of a w x h box: the box's own shape, scaled
 * down until its longest side is at most `maxSide`, and never smaller than one
 * pixel a side.
 * @param {number} w
 * @param {number} h
 * @param {number} maxSide
 * @returns {{ width: number, height: number }}
 */
export function posterSize(w, h, maxSide) {
  const width0 = Math.max(0, Number(w) || 0);
  const height0 = Math.max(0, Number(h) || 0);
  const longest = Math.max(width0, height0);
  const k = longest > maxSide ? maxSide / longest : 1;
  return {
    width: Math.max(1, Math.round(width0 * k)),
    height: Math.max(1, Math.round(height0 * k)),
  };
}

/**
 * Where each frame starts in the film, counted in beats. A held frame gives its
 * actor more time to move across, so this is the clock actors follow.
 * @param {object[]} frames a playbook's frames
 * @returns {number[]}
 */
function startsOf(frames) {
  const list = Array.isArray(frames) && frames.length ? frames : [{ hold: 1 }];
  const starts = [];
  let walked = 0;
  for (const frame of list) {
    starts.push(walked);
    walked += Math.max(1, Number(frame && frame.hold) || 1);
  }
  return starts;
}

/**
 * A playbook's speed, made safe.
 * @param {object} book
 * @returns {number}
 */
function fpsOf(book) {
  return book && Number(book.fps) > 0 ? Number(book.fps) : 12;
}

/**
 * Where one actor is at a moment of the film: the pose the painter draws.
 *
 * Motion follows TIME in the film's forward timeline, holds included, never
 * frame numbers, so a held frame gives the actor twice the time to travel the
 * same distance. 'gentle' eases with a smooth start and stop; 'even' goes
 * straight. The picture and the mirroring switch at the key, because there is
 * nothing sensible in between two faces. A hide key hides the actor until its
 * next key, with no tweening across the gap.
 *
 * Before its first key the actor is hidden but still hands back usable
 * numbers, so a caller never has to check for null.
 *
 * @param {object} book a playbook
 * @param {number} actorIndex
 * @param {number} filmMs the film's own time, forwards (see player.atTime)
 * @returns {{ x: number, y: number, scale: number, rot: number, flipX: boolean, hide: boolean, sprite: string | null }}
 */
export function poseAt(book, actorIndex, filmMs) {
  const actors = book && Array.isArray(book.actors) ? book.actors : [];
  const actor = actors[actorIndex];
  const keys = actor && Array.isArray(actor.keys) ? actor.keys : [];
  if (!keys.length) {
    return { x: 0, y: 0, scale: 1, rot: 0, flipX: false, hide: true, sprite: null };
  }
  const starts = startsOf(book && book.frames);
  const speed = fpsOf(book);
  const time = Math.max(0, Number(filmMs) || 0);
  const beatAt = (frame) => starts[Math.max(0, Math.min(starts.length - 1, Math.floor(Number(frame) || 0)))];

  const poseOf = (key) => ({
    x: Number(key.x) || 0,
    y: Number(key.y) || 0,
    scale: Number(key.scale) > 0 ? Number(key.scale) : 1,
    rot: Number(key.rot) || 0,
    flipX: key.flipX === true,
    hide: key.hide === true,
    sprite: typeof key.sprite === 'string' ? key.sprite : null,
  });

  const beat = (time * speed) / 1000;
  let current = -1;
  for (let i = 0; i < keys.length; i += 1) {
    if (beatAt(keys[i].f) <= beat) current = i;
  }
  if (current < 0) return { ...poseOf(keys[0]), hide: true };
  const from = keys[current];
  const fromPose = poseOf(from);
  if (current === keys.length - 1) return fromPose;

  const next = keys[current + 1];
  const fromBeat = beatAt(from.f);
  const toBeat = beatAt(next.f);
  const span = Math.max(1e-6, toBeat - fromBeat);
  const raw = Math.max(0, Math.min(1, (beat - fromBeat) / span));
  const t = actor.ease === 'gentle' ? raw * raw * (3 - 2 * raw) : raw;
  const toPose = poseOf(next);
  return {
    x: fromPose.x + (toPose.x - fromPose.x) * t,
    y: fromPose.y + (toPose.y - fromPose.y) * t,
    scale: fromPose.scale + (toPose.scale - fromPose.scale) * t,
    rot: fromPose.rot + (toPose.rot - fromPose.rot) * t,
    flipX: fromPose.flipX,
    hide: fromPose.hide,
    sprite: fromPose.sprite,
  };
}

/** How far a landing squashes an actor, at the moment of contact. */
const SQUASH_AMOUNT = 0.15;
/** How many beats the squash takes to ease back to normal. */
const SQUASH_BEATS = 2;
/** How far fast movement stretches an actor, at most. */
const STRETCH_AMOUNT = 0.1;
/** The vertical speed, in stage units a beat, that counts as fast. */
const FAST_SPEED = 300;

/**
 * The extra scale a squash-and-stretch actor wears at one moment (the
 * parent-approved extra; without `squash: true` this is never called).
 *
 * It squashes on the beat the actor lands — when its fall stops or turns round
 * — and stretches a little while it moves fast. The pivot is the bottom centre,
 * which the painter applies, so a landing actor stays on the ground.
 *
 * @param {object} book a playbook
 * @param {object} actor
 * @param {number} filmMs
 * @returns {{ sx: number, sy: number }}
 */
function squashAt(book, actor, filmMs) {
  const keys = actor && Array.isArray(actor.keys) ? actor.keys : [];
  const starts = startsOf(book && book.frames);
  const speed = fpsOf(book);
  const beat = (Math.max(0, Number(filmMs) || 0) * speed) / 1000;
  const beatAt = (key) => starts[Math.max(0, Math.min(starts.length - 1, Math.floor(Number(key.f) || 0)))];
  let contact = -Infinity;
  let slope = 0;
  let current = -1;
  for (let i = 1; i < keys.length; i += 1) {
    const before = beatAt(keys[i - 1]);
    const here = beatAt(keys[i]);
    const falling = (Number(keys[i].y) - Number(keys[i - 1].y)) / Math.max(1e-6, here - before);
    let after = 0;
    if (i + 1 < keys.length) {
      const later = beatAt(keys[i + 1]);
      after = (Number(keys[i + 1].y) - Number(keys[i].y)) / Math.max(1e-6, later - here);
    }
    if (falling > 0 && after <= 0 && here <= beat) contact = here;
  }
  for (let i = 0; i < keys.length; i += 1) {
    if (beatAt(keys[i]) <= beat) current = i;
  }
  if (current >= 0 && current + 1 < keys.length) {
    const before = beatAt(keys[current]);
    const here = beatAt(keys[current + 1]);
    slope = (Number(keys[current + 1].y) - Number(keys[current].y)) / Math.max(1e-6, here - before);
  }
  let landed = 0;
  if (contact > -Infinity) {
    const left = 1 - Math.max(0, (beat - contact) / SQUASH_BEATS);
    landed = left > 0 ? left * left * (3 - 2 * left) : 0;
  }
  const quick = Math.min(1, Math.abs(slope) / FAST_SPEED) * (1 - landed);
  return {
    sx: (1 + SQUASH_AMOUNT * landed) * (1 - STRETCH_AMOUNT * quick),
    sy: (1 - SQUASH_AMOUNT * landed) * (1 + STRETCH_AMOUNT * quick),
  };
}

/**
 * Paint one moment of a flipbook: the paper, the frame that is showing, then
 * every actor in array order, so a later actor covers an earlier one.
 *
 * Everything is clipped to the stage box exactly as `drawFrame` clips, so an
 * actor half off the stage is cut off. An actor is its sprite, centred on
 * (x, y), `w * scale` by `h * scale` stage units, turned by `rot` about that
 * centre and mirrored when `flipX` is true.
 *
 * `sprites` looks a picture up by name. When it is null (or has no picture for
 * that name) the actor is skipped: a drawings-only cartoon paints exactly as it
 * always did.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} book a playbook
 * @param {number} filmMs the film's own time, forwards
 * @param {{ x: number, y: number, scale: number, width: number, height: number }} fit
 * @param {{ sprites?: ((spriteKey: string) => CanvasImageSource | null) | null, paper?: string | null }} [options]
 */
export function paintAt(ctx, book, filmMs, fit, { sprites = null, paper = null } = {}) {
  const frames = book && Array.isArray(book.frames) ? book.frames : [];
  const starts = startsOf(frames);
  const speed = fpsOf(book);
  const beatAtNow = (Math.max(0, Number(filmMs) || 0) * speed) / 1000;
  let index = starts.length - 1;
  for (let i = 0; i < starts.length; i += 1) {
    if (starts[i] <= beatAtNow) index = i;
  }
  drawFrame(ctx, frames[index] || null, fit, { paper });

  const actors = book && Array.isArray(book.actors) ? book.actors : [];
  if (!actors.length || typeof sprites !== 'function') return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(fit.x, fit.y, fit.width, fit.height);
  ctx.clip();
  for (let i = 0; i < actors.length; i += 1) {
    const actor = actors[i];
    if (!actor) continue;
    const pose = poseAt(book, i, filmMs);
    if (pose.hide) continue;
    const picture = sprites(pose.sprite);
    if (!picture) continue;
    const w = Math.max(1, Number(actor.w) || 1) * pose.scale * fit.scale;
    const h = Math.max(1, Number(actor.h) || 1) * pose.scale * fit.scale;
    ctx.save();
    ctx.translate(fit.x + pose.x * fit.scale, fit.y + pose.y * fit.scale);
    ctx.rotate((pose.rot * Math.PI) / 180);
    ctx.scale(pose.flipX ? -1 : 1, 1);
    if (actor.squash === true) {
      const squash = squashAt(book, actor, filmMs);
      ctx.translate(0, h / 2);
      ctx.scale(squash.sx, squash.sy);
      ctx.translate(0, -h / 2);
    }
    ctx.drawImage(picture, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.restore();
}
