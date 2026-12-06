/**
 * Wrong-PIN lockout (plan B11), kept as a pure state machine so it can be
 * tested without a browser.
 *
 * Three wrong tries lock the panel for 30 seconds. Every further wrong try
 * doubles the wait (30 s, 60 s, 120 s, …), so guessing gets slower and slower.
 */

/** Wrong tries allowed before the first lock, within one dialog visit. */
export const FREE_TRIES = 3;

/** The first lock lasts this long. */
export const FIRST_LOCK_MS = 30000;

/** A lock never grows past this, so a grown-up is never shut out for long. */
export const MAX_LOCK_MS = 30 * 60 * 1000;

/**
 * How long the lock lasts after a given number of wrong tries altogether.
 * @param {number} failures total wrong tries so far (3 or more)
 * @returns {number} milliseconds, 0 when there is no lock yet
 */
export function lockMillis(failures) {
  const count = Math.floor(Number(failures));
  if (!Number.isFinite(count) || count < FREE_TRIES) return 0;
  const doublings = Math.min(count - FREE_TRIES, 10);
  return Math.min(FIRST_LOCK_MS * Math.pow(2, doublings), MAX_LOCK_MS);
}

/**
 * Create a lockout that the caller drives with a clock.
 * @param {() => number} [now] milliseconds since the epoch
 * @returns {{ attempts: () => number, blocked: () => boolean, remaining: () => number, fail: () => number, reset: () => void }}
 */
export function createLockout(now) {
  const clock = typeof now === 'function' ? now : () => Date.now();
  let failures = 0;
  let until = 0;

  return {
    /** How many wrong tries so far (not counting the current dialog). */
    attempts() {
      return failures;
    },
    /** Is the panel still locked? */
    blocked() {
      return clock() < until;
    },
    /** Milliseconds left on the lock, 0 when free to try. */
    remaining() {
      const left = until - clock();
      return left > 0 ? left : 0;
    },
    /**
     * Record a wrong try. Returns the length of the lock it starts, 0 if none.
     * @returns {number}
     */
    fail() {
      failures += 1;
      const wait = lockMillis(failures);
      if (wait > 0) until = clock() + wait;
      return wait;
    },
    /** Forget every wrong try (after a correct PIN, or a new visit). */
    reset() {
      failures = 0;
      until = 0;
    },
  };
}

/**
 * A sentence for the lock, for the PIN dialog.
 * @param {number} millis
 * @returns {string}
 */
export function lockMessage(millis) {
  const seconds = Math.max(1, Math.ceil(Number(millis) / 1000));
  return `Too many tried PINs. Please wait ${seconds} seconds.`;
}
