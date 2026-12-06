/**
 * The bouncing ball starter: three ready-made frames that show a child what a
 * flipbook is, so "🏀 Try the bouncing ball" has something to show at once.
 *
 * The same three frames come back every call. They are plain format v2 frames:
 * a brown ground line on every frame and a red ball drawn as a closed polyline
 * with the drawing package's own ellipse, rounded to whole stage units.
 */

import { STAGE } from '../../format/flipbook.js';
import { ellipsePoints } from '../drawing/geometry.js';

/** The ground line every frame shares. */
const GROUND_COLOR = '#6d4c41';
const GROUND_WIDTH = 8;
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
 * @returns {{ color: string, width: number, points: number[] }}
 */
function ballStroke(points) {
  return { color: BALL_COLOR, width: BALL_WIDTH, points };
}

/**
 * @returns {{ color: string, width: number, points: number[] }}
 */
function groundStroke() {
  return { color: GROUND_COLOR, width: GROUND_WIDTH, points: [0, GROUND_Y, STAGE.width, GROUND_Y] };
}

/**
 * The three frames of the bouncing ball, always the same: high up, squashed on
 * the ground, then going back up.
 * @returns {{ id: string, hold: number, strokes: object[] }[]}
 */
export function bouncingBall() {
  return [
    {
      id: 'f1',
      hold: 1,
      strokes: [
        groundStroke(),
        // A circle 160 across, centred at x 500, y 200.
        ballStroke(ellipse(420, 120, 580, 280)),
      ],
    },
    {
      id: 'f2',
      hold: 1,
      strokes: [
        groundStroke(),
        // Wider than tall, its bottom resting on the ground line.
        ballStroke(ellipse(400, 600, 600, 696)),
      ],
    },
    {
      id: 'f3',
      hold: 1,
      strokes: [
        groundStroke(),
        // A circle again, on its way back up, centred at x 500, y 350.
        ballStroke(ellipse(420, 270, 580, 430)),
      ],
    },
  ];
}
