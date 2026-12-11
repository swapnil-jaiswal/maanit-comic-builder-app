/**
 * The bin check at app start-up (O2). Pure orchestration so it can be tested
 * without the page; src/save/ui.js setupMyComics wires the real pieces in.
 */
import { binCheckStep } from './projects.js';

/** One run per check function: asking again returns the first run's promise. */
const runs = new WeakMap();

/**
 * Run `check` once, after the first paint and when the page is idle, never on
 * the start-up path: requestAnimationFrame -> then requestIdleCallback (timeout
 * 5000) or, without it, setTimeout(.., 0). A second call returns the first
 * call's promise. A check that throws is caught (console.warn) and resolves.
 * @param {() => Promise<unknown>} check
 * @param {{ win?: { requestAnimationFrame?: Function, requestIdleCallback?: Function, setTimeout: Function } }} [options]
 * @returns {Promise<void>}
 */
export function afterFirstPaint(check, options = {}) {
  const earlier = runs.get(check);
  if (earlier) return earlier;
  const win = options.win || globalThis;
  const promise = new Promise((resolve) => {
    const run = async () => {
      try {
        await check();
      } catch (e) {
        console.warn('The bin check at start-up failed:', e);
      }
      resolve();
    };
    const idle = () => {
      try {
        if (typeof win.requestIdleCallback === 'function') win.requestIdleCallback(run, { timeout: 5000 });
        else win.setTimeout(run, 0);
      } catch (e) {
        console.warn('The bin check at start-up could not be scheduled:', e);
        resolve();
      }
    };
    try {
      if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(idle);
      else idle();
    } catch (e) {
      console.warn('The bin check at start-up could not be scheduled:', e);
      resolve();
    }
  });
  runs.set(check, promise);
  return promise;
}

/**
 * The same check My comics runs on opening, but quiet: it says nothing, opens
 * nothing, and is safe to run before or alongside the My comics one.
 *   1. step = binCheckStep(readSeen(), now)          (same clock rule as today)
 *   2. expired = await purge(now)  (ComicStore.purgeBin with openId and
 *      isOpenElsewhere); counted = it resolved
 *   3. markSeen(now) ONLY when counted && !step.jumped: a jump found at
 *      start-up is left for My comics to say out loud ("the time on this laptop
 *      looks wrong") — the count itself is per row, so nothing is counted twice
 *   4. await checkCast(now)  (the My cast bin, same moment; it marks its own stamp)
 * Never throws: a failing step is console.warn'ed and the next still runs.
 * @param {{ now: number, readSeen: () => (number | null), markSeen: (now: number) => void,
 *   purge: (now: number) => Promise<unknown[]>, checkCast: (now: number) => Promise<unknown> }} parts
 * @returns {Promise<{ expired: number, jumped: boolean, counted: boolean }>}
 */
export async function binCheckAtStart(parts) {
  const { now } = parts;
  let jumped = false;
  let expired = 0;
  let counted = false;
  try {
    jumped = Boolean(binCheckStep(parts.readSeen(), now).jumped);
  } catch (e) {
    console.warn('Could not read the bin stamp at start-up:', e);
  }
  try {
    const gone = await parts.purge(now);
    expired = Array.isArray(gone) ? gone.length : 0;
    counted = true;
  } catch (e) {
    console.warn('Could not check the bin at start-up:', e);
  }
  if (counted && !jumped) {
    try {
      parts.markSeen(now);
    } catch (e) {
      console.warn('Could not write the bin stamp at start-up:', e);
    }
  }
  try {
    await parts.checkCast(now);
  } catch (e) {
    console.warn('Could not check the bin of My cast at start-up:', e);
  }
  return { expired, jumped, counted };
}
