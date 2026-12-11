/**
 * Polish P4, items 6 and 11: the 4-pose sheet asks only for NEW poses, so the
 * words and the tiles never argue with a red "already a pose" line.
 * Fails on main: poseSheet.js has no sheetPoses(), and posePrompt() always asks
 * for standing, waving, running, jumping.
 *
 * Contract:
 *   sheetPoses(taken?: string[]) -> string[4]  the first 4 of prompt.js POSES
 *     whose name (case-insensitive) is not in `taken`, in POSES order.
 *   posePrompt(name, { taken }) asks for exactly sheetPoses(taken).
 *   posePrompt(name) with no taken is unchanged (first 4 POSES).
 */
import { describe, it, expect } from 'vitest';
import { POSES } from '../../src/packages/mychars/prompt.js';
import { posePrompt, sheetPoses } from '../../src/packages/mychars/poseSheet.js';
import { leftOutLine } from '../../src/packages/mychars/poseSheetStep.js';

describe('sheetPoses', () => {
  it('is the first four poses when nothing is taken', () => {
    expect(sheetPoses([])).toEqual(POSES.slice(0, 4));
    expect(sheetPoses()).toEqual(POSES.slice(0, 4));
  });

  it('skips poses the character already has, case and all', () => {
    expect(sheetPoses(['Standing'])).toEqual(['waving', 'running', 'jumping', 'sitting']);
    expect(sheetPoses(['standing', 'running'])).toEqual(['waving', 'jumping', 'sitting', 'pointing']);
  });

  it('always gives four names while the list has four left', () => {
    const out = sheetPoses(POSES.slice(0, 4));
    expect(out).toHaveLength(4);
    for (const n of out) expect(POSES.slice(0, 4)).not.toContain(n);
  });
});

describe('posePrompt with taken poses', () => {
  it('asks only for the new poses', () => {
    const words = posePrompt('Robo', { taken: ['standing'] });
    expect(words).not.toMatch(/standing/i);
    for (const n of sheetPoses(['standing'])) expect(words).toContain(n);
    expect(words).toContain('Robo');
  });

  it('is unchanged without taken poses', () => {
    const words = posePrompt('Robo');
    for (const n of POSES.slice(0, 4)) expect(words).toContain(n);
  });
});

describe('leftOutLine for the default tiles', () => {
  it('says nothing when the tiles are the new poses', () => {
    const taken = new Set(['standing']);
    const cells = sheetPoses(['standing']).map((name) => ({ name, on: true }));
    expect(leftOutLine(cells, { taken, room: 10 })).toBe('');
  });
});

describe('posePrompt for a character with 5 or more poses (fewer than four new ones)', () => {
  it('asks for exactly the new poses and says the other cells stay empty', () => {
    const taken = POSES.slice(0, POSES.length - 2);
    const fresh = sheetPoses(taken);
    expect(fresh).toEqual(POSES.slice(POSES.length - 2));
    const words = posePrompt('Robo', { taken });
    for (const n of fresh) expect(words).toContain(n);
    for (const n of taken) expect(words).not.toContain(n);
    expect(words).toContain(`in the first ${fresh.length} cells`);
    expect(words).toContain('Leave the other 2 cells plain white and empty');
    expect(words).not.toContain('all four cells');
  });

  it('says "cell" for one new pose', () => {
    const words = posePrompt('Robo', { taken: POSES.slice(0, POSES.length - 1) });
    expect(words).toContain('in the first 1 cell ');
    expect(words).toContain('Leave the other 3 cells plain white and empty');
  });

  it('keeps the four-cell words when four or more poses are new', () => {
    const words = posePrompt('Robo', { taken: POSES.slice(0, 4) });
    expect(words).toContain('the same character in all four cells');
    expect(words).not.toContain('Leave the other');
  });
});
