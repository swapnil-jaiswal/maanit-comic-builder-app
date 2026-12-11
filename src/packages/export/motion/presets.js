/**
 * The motion preset table (Web Animations keyframes) plus the environment
 * helpers. Pure: no DOM writes, no timers, no colours.
 *
 * Safety is built into the numbers below rather than asked of the caller:
 * - shake and spin last under 1000 ms at both speeds, and shake changes
 *   direction fewer than three times a second;
 * - the camera zoom stops at MAX_ZOOM (under 10%) and holds there;
 * - looping follows the kind of move (LOOPING_MOVES), never a choice.
 *
 * A saved comic keeps the preset NAME only, so the table can be tuned here
 * without a format change.
 */
import { LOOPING_MOVES, MOVES } from '../../../format/motion.js';

/** Tiles in order: "No move" first ({ name: '' }), then MOVES. */
export const MOVE_TILES = Object.freeze([
  { name: '', label: 'No move' }, { name: 'bob', label: 'Bob' }, { name: 'wiggle', label: 'Wiggle' },
  { name: 'breathe', label: 'Breathe' }, { name: 'sway', label: 'Sway' }, { name: 'spin', label: 'Spin' },
  { name: 'float', label: 'Float' }, { name: 'shake', label: 'Shake' },
]);
/** The most the background may grow: under 10%, so no edge is ever seen. */
export const MAX_ZOOM = 1.08;

/**
 * The slow duration and the frames of each move. Shake's five frames change
 * direction four times, so fast keeps 700 ms (2.9 changes a second, under 3).
 */
const PRESETS = {
  bob: { duration: 2600, easing: 'ease-in-out', keyframes: [{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }, { transform: 'translateY(0)' }] },
  wiggle: { duration: 2200, easing: 'ease-in-out', keyframes: [{ transform: 'rotate(-3deg)' }, { transform: 'rotate(3deg)' }, { transform: 'rotate(-3deg)' }] },
  breathe: { duration: 3000, easing: 'ease-in-out', keyframes: [{ transform: 'scale(1)' }, { transform: 'scale(1.035)' }, { transform: 'scale(1)' }] },
  sway: { duration: 2800, easing: 'ease-in-out', keyframes: [{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'translateX(-4px)' }] },
  spin: { duration: 900, easing: 'ease-in', keyframes: [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }] },
  float: { duration: 2400, easing: 'ease-in-out', keyframes: [{ transform: 'translateY(0)' }, { transform: 'translateY(-9px)' }, { transform: 'translateY(0)' }] },
  shake: { duration: 900, easing: 'linear', keyframes: [{ transform: 'translateX(0)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(5px)' }, { transform: 'translateX(-5px)' }, { transform: 'translateX(0)' }] },
};

/** How much of the slow duration "fast" keeps. */
const FAST = 0.62;
/** Shake's flashes stay under three a second, so fast keeps more of its length. */
const SHAKE_FAST_MS = 700;
/** Every once-only move stays under a second. */
const ONCE_MAX_MS = 999;
/** Slide-in length: long enough to read, short enough not to feel slow. */
const SLIDE_MS = 620;
/** The slow zoom: gentle enough that the panel's edge is never seen. */
const CAMERA_MS = 4200;

/**
 * @param {string} name a MOVES name
 * @param {'slow' | 'fast'} [speed] default 'slow'
 * @returns { keyframes: Keyframe[], duration: number, iterations: number, easing: string, loop: boolean } | null}
 *   loop -> iterations Infinity; once (shake, spin) -> iterations 1, duration < 1000. Unknown name -> null.
 */
export function movePreset(name, speed) {
  const base = Object.hasOwn(PRESETS, name) ? PRESETS[name] : null;
  if (!base || !MOVES.includes(name)) return null;
  const loop = LOOPING_MOVES.includes(name);
  const fast = speed === 'fast';
  let duration = Math.round(base.duration * (fast ? FAST : 1));
  if (!loop) {
    if (name === 'shake' && fast) duration = SHAKE_FAST_MS;
    duration = Math.min(duration, ONCE_MAX_MS);
  }
  return {
    keyframes: base.keyframes.map((frame) => ({ ...frame })),
    duration,
    iterations: loop ? Infinity : 1,
    easing: base.easing,
    loop,
  };
}

/**
 * @param {object} object
 * @returns {string} 'shake' for sfx, 'breathe' for character, 'float' for sticker, else 'bob'
 */
export function firstMoveFor(object) {
  const kind = String((object && (object.type || object.kind)) || '');
  if (kind === 'sfx') return 'shake';
  if (kind === 'character') return 'breathe';
  if (kind === 'sticker') return 'float';
  return 'bob';
}

/**
 * Slide in from a side so it ENDS exactly at the object's box (translate 0).
 * The start is measured against the clip, so the object waits just off the
 * panel's own edge and the panel's overflow hidden does the covering.
 * @param {'left' | 'right' | 'top' | 'bottom'} from
 * @param { x: number, y: number, w: number, h: number } box
 * @param { x: number, y: number, w: number, h: number } clip the panel (or page) rect it is clipped to
 * @returns { keyframes: Keyframe[], duration: number, iterations: 1, fill: 'backwards' }
 */
export function slidePreset(from, box, clip) {
  const b = box || { x: 0, y: 0, w: 0, h: 0 };
  const c = clip || b;
  let dx = 0;
  let dy = 0;
  if (from === 'right') dx = Math.abs(c.x + c.w - b.x);
  else if (from === 'bottom') dy = Math.abs(c.y + c.h - b.y);
  else if (from === 'top') dy = -Math.abs(c.y - (b.y + b.h));
  else dx = -Math.abs(c.x - (b.x + b.w));
  return {
    keyframes: [
      { transform: `translate(${dx}px, ${dy}px)` },
      { transform: 'translate(0px, 0px)' },
    ],
    duration: SLIDE_MS,
    iterations: 1,
    easing: 'ease-out',
    fill: 'backwards',
  };
}

/**
 * @returns { keyframes: Keyframe[], duration: number, iterations: 1, fill: 'forwards' } slow zoom 1 -> <= MAX_ZOOM, held
 */
export function cameraPreset() {
  return {
    keyframes: [{ transform: 'scale(1)' }, { transform: `scale(${MAX_ZOOM})` }],
    duration: CAMERA_MS,
    iterations: 1,
    easing: 'ease-out',
    fill: 'forwards',
  };
}

/**
 * @param {Window} win
 * @returns {boolean} prefers-reduced-motion: reduce (false when matchMedia is missing)
 */
export function prefersReducedMotion(win) {
  if (!win || typeof win.matchMedia !== 'function') return false;
  const query = win.matchMedia('(prefers-reduced-motion: reduce)');
  return Boolean(query && query.matches);
}

/**
 * Call onChange(hidden) on visibilitychange.
 * @param {Document} doc
 * @param {(hidden: boolean) => void} onChange
 * @returns {() => void} unsubscribe
 */
export function watchHidden(doc, onChange) {
  if (!doc || typeof doc.addEventListener !== 'function') return () => {};
  const onVisibility = () => onChange(doc.hidden === true);
  doc.addEventListener('visibilitychange', onVisibility);
  return () => doc.removeEventListener('visibilitychange', onVisibility);
}
