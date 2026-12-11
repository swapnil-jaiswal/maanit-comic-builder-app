/** B3: mychars/prompt.js: empty fields leave their instruction out; the two new poses. Failing first. */
import { describe, expect, it } from 'vitest';
import * as prompt from '../src/packages/mychars/prompt.js';

const build = prompt.buildPrompt;

describe('character prompt', () => {
  it('knows the two pose-sheet poses', () => {
    expect(prompt.POSES).toContain('seen from the side');
    expect(prompt.POSES).toContain('from behind');
    expect(prompt.POSES[0]).toBe('standing');
  });
  it('an empty pose and style leave their instruction out', () => {
    expect(typeof build).toBe('function');
    const full = build({ who: 'a robot', clothes: 'a cape', colours: 'red', pose: 'waving', style: 'cartoon' });
    const bare = build({ who: 'a robot', clothes: '', colours: '', pose: '', style: '' });
    expect(full).toMatch(/waving/);
    expect(bare).not.toMatch(/waving|cartoon|undefined/);
    expect(bare).toMatch(/a robot/);
    expect(bare.length).toBeLessThan(full.length);
  });
});
