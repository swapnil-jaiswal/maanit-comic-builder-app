/**
 * The starters: ready-made pictures a child can flip straight away, and then
 * change.
 *
 * - `bouncingBall()` is six frames of a ball falling, landing and rising, at the
 *   12 frames a second a new flipbook runs at. The ball's steps are small near
 *   the top of its bounce and big near the floor, which is what makes a bounce
 *   look like a bounce rather than a lift.
 * - `waveLesson()` is a three-frame lesson, "wave without moving your feet": the
 *   arm swings while the feet stay exactly where they are, so a child can see
 *   that only one thing has to change between two pictures. It is offered into
 *   an empty flipbook, or after asking when the flipbook already has drawings
 *   (`waveOffer` says which).
 *
 * Every frame is plain format data: a brown ground line and drawings made of
 * strokes on the fixed 1000 x 750 stage, rounded to whole units. The frames are
 * editable like any others, and the same frames come back every call.
 */

import { STAGE } from '../../format/flipbook.js';
import { ellipsePoints } from '../drawing/geometry.js';

/** The ground line every bouncing-ball frame shares. */
const GROUND_COLOR = '#6d4c41';
const GROUND_WIDTH = 8;
/** The ink the lesson is drawn in. */
const INK = '#000000';
const INK_WIDTH = 6;
/** The ball. Its width and height match, so it stays round in the air. */
const BALL_COLOR = '#e53935';
const BALL_WIDTH = 6;
/** Straight pieces around the ball; 32 puts a point on each side and top. */
const ELLIPSE_SEGMENTS = 32;
/** The ground sits just above the bottom of the stage, leaving room for the line. */
const GROUND_Y = 700;

/**
 * @param {number[]} points
 * @returns {number[]} the same path in whole stage units
 */
function whole(points) {
  const out = [];
  for (const value of points) out.push(Math.round(value));
  return out;
}

/**
 * A closed ellipse on the stage, as the drawing package builds one.
 * @param {number} left
 * @param {number} top
 * @param {number} right
 * @param {number} bottom
 * @returns {number[]}
 */
function ellipse(left, top, right, bottom) {
  return whole(ellipsePoints({ x: left, y: top }, { x: right, y: bottom }, ELLIPSE_SEGMENTS));
}

/**
 * @param {number[]} points
 * @param {string} [color]
 * @param {number} [width]
 * @returns {{ color: string, width: number, points: number[] }}
 */
function stroke(points, color = INK, width = INK_WIDTH) {
  return { color, width, points };
}

/**
 * @returns {{ color: string, width: number, points: number[] }}
 */
function groundStroke() {
  return stroke([0, GROUND_Y, STAGE.width, GROUND_Y], GROUND_COLOR, GROUND_WIDTH);
}

/**
 * The six frames of the bouncing ball, always the same: high up, a small step
 * down, a bigger one, the landing (held for two turns), the first way back up,
 * and the top of the bounce again.
 * @returns {{ id: string, hold: number, strokes: object[] }[]}
 */
export function bouncingBall() {
  return [
    { id: 'f1', hold: 1, strokes: [groundStroke(), stroke(ellipse(420, 100, 580, 260), BALL_COLOR, BALL_WIDTH)] },
    { id: 'f2', hold: 1, strokes: [groundStroke(), stroke(ellipse(420, 220, 580, 380), BALL_COLOR, BALL_WIDTH)] },
    { id: 'f3', hold: 1, strokes: [groundStroke(), stroke(ellipse(420, 390, 580, 550), BALL_COLOR, BALL_WIDTH)] },
    // On the floor: wider than tall, its bottom resting on the ground line.
    { id: 'f4', hold: 2, strokes: [groundStroke(), stroke(ellipse(400, 600, 600, 696), BALL_COLOR, BALL_WIDTH)] },
    { id: 'f5', hold: 1, strokes: [groundStroke(), stroke(ellipse(420, 370, 580, 530), BALL_COLOR, BALL_WIDTH)] },
    { id: 'f6', hold: 1, strokes: [groundStroke(), stroke(ellipse(420, 180, 580, 340), BALL_COLOR, BALL_WIDTH)] },
  ];
}

/** The feet, the body, the head and the arm, in that order, on one frame. */
function waveFrame(id, armPoints) {
  return {
    id,
    hold: 1,
    strokes: [
      // The feet: the same three points on every frame, so they never move.
      stroke([400, 700, 500, 700, 600, 700]),
      stroke([500, 700, 500, 600, 500, 500]),
      stroke(ellipse(460, 420, 540, 500)),
      // The arm, from the shoulder to the hand: three points, so it can be
      // blended with the same arm on the next frame.
      stroke(armPoints),
    ],
  };
}

/**
 * The three frames of "wave without moving your feet": the arm down, the arm up,
 * the arm down again. Each frame has the same strokes in the same order with the
 * same number of points, so Fill in between works on them.
 * @returns {{ id: string, hold: number, strokes: object[] }[]}
 */
export function waveLesson() {
  return [
    waveFrame('f1', [500, 540, 470, 600, 450, 650]),
    waveFrame('f2', [500, 540, 560, 510, 600, 450]),
    waveFrame('f3', [500, 540, 540, 590, 570, 640]),
  ];
}

/**
 * Is the wave lesson on offer, and does it need a grown-up's yes first? An
 * empty flipbook takes the lesson straight away; a flipbook that already has
 * drawings asks before its pictures are replaced.
 * @param {{ frames?: { strokes?: object[] }[] } | null} object the flipbook
 * @param {boolean} [confirmed] the child has already said yes to replacing
 * @returns {{ show: boolean, ask: boolean }}
 */
export function waveOffer(object, confirmed = false) {
  const frames = object && Array.isArray(object.frames) ? object.frames : [];
  const empty = frames.length <= 1 && !frames.some((frame) => frame && Array.isArray(frame.strokes) && frame.strokes.length);
  return { show: true, ask: !empty && confirmed !== true };
}
