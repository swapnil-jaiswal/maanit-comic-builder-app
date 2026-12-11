// @vitest-environment jsdom
/**
 * A5: object bar wiring (objects/index.js). The DOM-level behaviour is proven by
 * e2e-mobile/f1-integration.spec.js after the join; here: the module imports the
 * contracts it must wire, and its source names every button.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const src = readFileSync(resolve(process.cwd(), 'src/packages/objects/index.js'), 'utf8');

describe('object bar wiring', () => {
  it('imports the F1 and F3 contracts', () => {
    expect(src).toMatch(/from '\.\/turns\.js'/);
    expect(src).toMatch(/from '\.\/moveBar\.js'/);
    expect(src).toMatch(/poseRequest\.js'/);
  });
  it('uses lieDownPatch, flatPatch, CHARACTER_TURN_HINT, buildMoveTiles, askForPose', () => {
    for (const name of ['lieDownPatch', 'flatPatch', 'CHARACTER_TURN_HINT', 'LIE_DOWN_LABEL', 'buildMoveTiles', 'askForPose', 'ADD_POSE_LINE']) expect(src).toContain(name);
  });
  it('no longer limits the turn pad to stickers', () => {
    expect(src).not.toMatch(/selected\(\)\.filter\(\(o\) => o\.type === 'sticker'\)/);
  });
});
