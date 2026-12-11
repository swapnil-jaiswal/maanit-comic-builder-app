// @vitest-environment jsdom
/**
 * B2: aipicture/index.js wiring + poseRequest.js. The dialog flow end to end is
 * e2e-mobile/f2-integration.spec.js after the join; here: poseRequest works and
 * index.js wires the contracts.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { POSE_EVENT, SIDE_POSE, BACK_POSE, askForPose } from '../src/packages/aipicture/poseRequest.js';

const src = readFileSync(resolve(process.cwd(), 'src/packages/aipicture/index.js'), 'utf8');

describe('pose request', () => {
  it('dispatches the pose event with the pose', () => {
    const got = [];
    const target = new EventTarget();
    target.addEventListener(POSE_EVENT, (e) => got.push(e.detail.pose));
    askForPose(SIDE_POSE, target); askForPose(BACK_POSE, target);
    expect(got).toEqual(['seen from the side', 'from behind']);
  });
  it('defaults to document', () => {
    let pose = '';
    document.addEventListener(POSE_EVENT, (e) => { pose = e.detail.pose; }, { once: true });
    askForPose(BACK_POSE);
    expect(pose).toBe(BACK_POSE);
  });
});

describe('index.js wiring', () => {
  it('uses startForm, buildStartRow and listens for the pose event', () => {
    for (const name of ['startForm', 'buildStartRow', 'POSE_EVENT']) expect(src).toContain(name);
  });
  it('no longer opens a character with POSES[0] / STYLES[0]', () => {
    expect(src).not.toMatch(/pose: POSES\[0\]/);
    expect(src).not.toMatch(/style: STYLES\[0\]/);
  });
  it('has the empty Choose… state', () => {
    expect(src).toContain('Choose…');
  });
});
