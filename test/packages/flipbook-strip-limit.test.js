// @vitest-environment jsdom
/* global document, HTMLCanvasElement -- provided by the jsdom environment */
import { describe, it, expect, beforeEach } from 'vitest';
import { createStrip, fullFramesMessage } from '../../src/packages/flipbook/strip.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';

/** jsdom has no 2D canvas; the strip draws nothing when it gets no context. */
beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  document.body.textContent = '';
});

function framesOf(n) {
  return Array.from({ length: n }, (_, i) => ({ id: `f${i + 1}`, hold: 1, strokes: [] }));
}

/** Build a strip for a flipbook with `count` frames. */
function mount(count) {
  const host = document.createElement('div');
  document.body.append(host);
  const state = { frames: framesOf(count), index: 0, said: [] };
  const api = {
    editor: {},
    pageId: 'p1',
    objectId: 'o1',
    getFrames: () => state.frames,
    getFrame: () => state.frames[Math.min(state.index, state.frames.length - 1)],
    getIndex: () => state.index,
    say: (text) => state.said.push(text),
  };
  const strip = createStrip({ host, api });
  const buttons = () => [...host.querySelectorAll('.flipbook-frameactions button')];
  return { strip, state, buttons, host };
}

describe('the frame buttons at the 48-frame limit', () => {
  it('says why they are grey in the title and to a screen reader', () => {
    const { strip, state, buttons } = mount(FLIP_LIMITS.maxFrames - 1);
    const [next, copy] = buttons();
    expect(next.disabled).toBe(false);
    expect(copy.disabled).toBe(false);
    expect(next.hasAttribute('title')).toBe(false);
    expect(next.hasAttribute('aria-label')).toBe(false);

    state.frames = framesOf(FLIP_LIMITS.maxFrames);
    state.index = FLIP_LIMITS.maxFrames - 1;
    strip.sync([`f${FLIP_LIMITS.maxFrames}`]);

    const message = fullFramesMessage();
    expect(message).toBe('That is the last frame you can add (48).');
    expect(next.disabled).toBe(true);
    expect(copy.disabled).toBe(true);
    expect(next.title).toBe(message);
    expect(copy.title).toBe(message);
    expect(next.getAttribute('aria-label')).toBe(message);
    expect(copy.getAttribute('aria-label')).toBe(message);
    // And it is said once in the studio's status line.
    expect(state.said).toEqual([message]);
  });

  it('does not repeat itself on every sync while the flipbook stays full', () => {
    const { strip, state } = mount(FLIP_LIMITS.maxFrames);
    strip.sync([]);
    strip.sync([]);
    expect(state.said).toEqual([]);
  });

  it('takes the message away when a frame is deleted again', () => {
    const { strip, state, buttons } = mount(FLIP_LIMITS.maxFrames);
    strip.sync([]);
    const [next] = buttons();
    expect(next.disabled).toBe(true);
    state.frames = framesOf(FLIP_LIMITS.maxFrames - 1);
    strip.sync([]);
    expect(next.disabled).toBe(false);
    expect(next.hasAttribute('title')).toBe(false);
    expect(next.hasAttribute('aria-label')).toBe(false);
  });
});
