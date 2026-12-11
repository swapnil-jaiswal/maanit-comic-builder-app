import { describe, it, expect } from 'vitest';
import { validateScene } from '../src/format/continuity.js';

const errs = (at) => {
  const e = [];
  validateScene({ at }, 's', (p, m) => e.push(`${p}: ${m}`));
  return e;
};

describe('scene.at is a full ISO date-time', () => {
  it.each(['2026-12-11T10:00:00.000Z', '2026-12-11T10:00:00Z', '2026-12-11T15:30:00+05:30'])('accepts %s', (at) => {
    expect(errs(at)).toEqual([]);
  });
  it.each(['2026-12-11', 'Dec 11 2026', '2026', '12/11/2026 10:00', '2026-12-11 10:00:00', '2026-12-11T10:00', '2026-13-45T10:00:00Z', ''])(
    'refuses %j',
    (at) => {
      expect(errs(at).join()).toMatch(/s\.at/);
    },
  );
});
