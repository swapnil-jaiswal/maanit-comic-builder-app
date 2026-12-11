// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderContinueBox } from '../../src/packages/aipicture/continuity/box.js';

const model = (over) => ({ ticked: true, choice: 'moment', reason: null, thumbUrl: 'blob:x', mode: 'two', heroName: null, message: null, ...over });
const handlers = () => ({ onTick: vi.fn(), onChoice: vi.fn(), onCopyPicture: vi.fn(), onCopyBoth: vi.fn(), onCopyHero: vi.fn() });
const visible = (el) => el && !el.closest('[hidden]');

describe('renderContinueBox', () => {
  it('ticked: box, thumbnail, three choices, two steps and the tip', () => {
    const box = renderContinueBox(model(), handlers());
    expect(box.matches('section.aipic-continue[data-continue]')).toBe(true);
    expect(box.textContent).toContain('Continue from the last scene');
    expect(box.querySelector('input[type=checkbox][name=aipic-continue]').checked).toBe(true);
    const radios = [...box.querySelectorAll('input[type=radio][name=aipic-continue-choice]')];
    expect(radios.map((r) => r.value)).toEqual(['moment', 'newTime', 'newPlace']);
    expect(radios[0].checked).toBe(true);
    expect(box.textContent).toContain('Same place, a moment later');
    expect(box.querySelector('img.aipic-continue-thumb').getAttribute('alt')).toBe('The last scene');
    const steps = box.querySelector('ol.aipic-continue-steps');
    expect(steps.textContent).toContain('Copy the last scene');
    expect(steps.textContent).toContain('same ChatGPT chat');
  });
  it('one-paste mode has one copy button', () => {
    const h = handlers();
    const box = renderContinueBox(model({ mode: 'one' }), h);
    const btn = [...box.querySelectorAll('button')].find((b) => /picture and the words/.test(b.textContent));
    btn.click();
    expect(h.onCopyBoth).toHaveBeenCalled();
    expect(box.textContent).not.toContain('Copy the last scene');
  });
  it('unticked hides the choices, thumbnail and steps, keeps the photo line', () => {
    const box = renderContinueBox(model({ ticked: false, reason: 'It is a photo.' }), handlers());
    expect(visible(box.querySelector('input[type=radio]'))).toBe(false);
    expect(visible(box.querySelector('img'))).toBe(false);
    expect(visible(box.querySelector('ol.aipic-continue-steps'))).toBe(false);
    expect(visible(box.querySelector('.aipic-continue-why'))).toBe(true);
  });
  it('reports the tick, the choice and the copies', () => {
    const h = handlers();
    const box = renderContinueBox(model({ heroName: 'Hero' }), h);
    const tick = box.querySelector('input[type=checkbox]');
    tick.click();
    expect(h.onTick).toHaveBeenCalledWith(false);
    box.querySelector('input[value=newPlace]').click();
    expect(h.onChoice).toHaveBeenCalledWith('newPlace');
    [...box.querySelectorAll('button')].find((b) => /Copy the last scene/.test(b.textContent)).click();
    expect(h.onCopyPicture).toHaveBeenCalled();
    [...box.querySelectorAll('button')].find((b) => b.textContent.includes("Copy Hero's picture")).click();
    expect(h.onCopyHero).toHaveBeenCalled();
  });
  it('no hero, no hero button; no thumbUrl, no img', () => {
    const box = renderContinueBox(model({ thumbUrl: null }), handlers());
    expect(box.textContent).not.toMatch(/'s picture/);
    expect(box.querySelector('img')).toBe(null);
  });
  it('refuses an unknown choice', () => {
    expect(() => renderContinueBox(model({ choice: 'later' }), handlers())).toThrow(TypeError);
  });
});
