// @vitest-environment jsdom
/**
 * FY2 1 (review, blocker): the box's own rules outrank the browser's `[hidden]`
 * rule, so an unticked "Continue from the last scene" must hide its thumbnail
 * and its three choices in the *browser*, not only in the attribute.
 *
 * The stylesheet injected here is the dialog's own (`DIALOG_CSS`), so a rule
 * that goes missing in src/packages/aipicture/index.js fails this test.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderContinueBox } from '../../src/packages/aipicture/continuity/box.js';
import { DIALOG_CSS } from '../../src/packages/aipicture/index.js';

const model = (over) => ({
  ticked: true, choice: 'moment', reason: null, thumbUrl: 'blob:x', mode: 'two', heroName: null, message: null, ...over,
});
const handlers = () => ({
  onTick: vi.fn(), onChoice: vi.fn(), onCopyPicture: vi.fn(), onCopyBoth: vi.fn(), onCopyHero: vi.fn(),
});

beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = DIALOG_CSS;
  document.head.append(style);
});

afterEach(() => {
  while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
});

/** The box as the dialog puts it on the screen (outside any <dialog> too). */
function mounted(over) {
  const box = renderContinueBox(model(over), handlers());
  document.body.append(box);
  return box;
}

describe('the continue box as the browser paints it', () => {
  it('ticked: the thumbnail and the three choices are shown', () => {
    const box = mounted();
    expect(window.getComputedStyle(box.querySelector('img.aipic-continue-thumb')).display).not.toBe('none');
    expect(window.getComputedStyle(box.querySelector('.aipic-continue-choice')).display).not.toBe('none');
  });

  it('unticked: the thumbnail is display:none, not merely [hidden]', () => {
    const box = mounted({ ticked: false });
    const thumb = box.querySelector('img.aipic-continue-thumb');
    expect(thumb.hasAttribute('hidden')).toBe(true);
    expect(window.getComputedStyle(thumb).display).toBe('none');
  });

  it('unticked: the three choices are display:none, not merely [hidden]', () => {
    const box = mounted({ ticked: false });
    const choices = box.querySelector('.aipic-continue-choice');
    expect(choices.hasAttribute('hidden')).toBe(true);
    expect(window.getComputedStyle(choices).display).toBe('none');
  });

  it('the radios have their own wrapper, so no dialog flex row can hold them open', () => {
    const box = mounted();
    const radios = [...box.querySelectorAll('input[type=radio][name=aipic-continue-choice]')];
    expect(radios).toHaveLength(3);
    for (const radio of radios) {
      expect(radio.closest('.aipic-continue-choice')).not.toBe(null);
      expect(radio.closest('.aipic-toggles')).toBe(null);
    }
    expect(box.querySelector('.aipic-continue-choice').classList.contains('aipic-toggles')).toBe(false);
  });
});
