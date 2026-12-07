/**
 * The ✖ button in the "Save a picture" box (src/packages/export/index.js).
 *
 * On a phone, making every page can outlast a child's patience, so the box's
 * ✖ turns into "Stop" and stops the job. On the laptop the button is hidden
 * from use while a file is being made, exactly as it always was: the phones
 * work must not change what a 1366x768 mouse window does.
 */
import { describe, it, expect } from 'vitest';
import { closeButtonPlan } from '../../src/packages/export/index.js';

describe('the export box on a laptop', () => {
  it('says "Close the box" and is disabled while a file is being made', () => {
    expect(closeButtonPlan(false, false)).toEqual({ label: '✖ Close the box', disabled: false, stops: false });
    expect(closeButtonPlan(false, true)).toEqual({ label: '✖ Close the box', disabled: true, stops: false });
  });

  it('never turns into a Stop button, so nothing new can be cancelled', () => {
    for (const busy of [true, false]) {
      expect(closeButtonPlan(false, busy).label).not.toContain('Stop');
      expect(closeButtonPlan(false, busy).stops).toBe(false);
    }
  });
});

describe('the export box on a phone', () => {
  it('turns into "✖ Stop" while a file is being made, and stays tappable', () => {
    expect(closeButtonPlan(true, true)).toEqual({ label: '✖ Stop', disabled: false, stops: true });
  });

  it('is the ordinary close button when nothing is running', () => {
    expect(closeButtonPlan(true, false)).toEqual({ label: '✖ Close the box', disabled: false, stops: false });
  });
});
