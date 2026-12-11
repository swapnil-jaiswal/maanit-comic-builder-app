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
