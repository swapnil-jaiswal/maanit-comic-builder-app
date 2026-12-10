// @vitest-environment jsdom
/**
 * Piece A4: the "change it" card for a just-pasted picture.
 * Fails today: src/packages/images/pasteCard.js does not exist yet.
 */
import { describe, it, expect, vi } from 'vitest';
import { cardModel, renderPasteCard } from '../../src/packages/images/pasteCard.js';

describe('cardModel', () => {
  it('three chips in order, the guess pressed', () => {
    const m = cardModel('character', 'character');
    expect(m.chips.map((c) => c.kind)).toEqual(['character', 'object', 'background']);
    expect(m.chips.map((c) => c.label)).toEqual(['🧑 Character', '📦 Object', '🏞️ Background']);
    expect(m.chips.filter((c) => c.pressed).map((c) => c.kind)).toEqual(['character']);
    expect(m.fix).toBe(true);
    expect(m.keep).toBe(true);
  });
  it('only a character offers Keep for other comics', () => {
    expect(cardModel('object', 'object').keep).toBe(false);
    expect(cardModel('background', 'object').keep).toBe(false);
  });
  it('presses the kind it is now, after a change', () => {
    const m = cardModel('background', 'object');
    expect(m.chips.find((c) => c.pressed).kind).toBe('background');
  });
  it('refuses an unknown kind', () => {
    expect(() => cardModel('sticker', 'object')).toThrow();
  });
});

describe('renderPasteCard', () => {
  function rendered(kind = 'character') {
    const box = document.createElement('div');
    const handlers = { onKind: vi.fn(), onUndo: vi.fn(), onFix: vi.fn(), onKeep: vi.fn() };
    renderPasteCard(box, cardModel(kind, kind), handlers);
    const byText = (t) => [...box.querySelectorAll('button')].find((b) => b.textContent === t);
    return { box, handlers, byText };
  }
  it('uses the existing button class only (no new colours, borders or shadows)', () => {
    const { box } = rendered();
    const buttons = [...box.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const b of buttons) {
      expect(b.className).toBe('mychars-btn');
      expect(b.getAttribute('style') || '').toBe('');
      expect(b.type).toBe('button');
    }
    expect(box.querySelector('style')).toBeNull();
  });
  it('the guessed chip is aria-pressed', () => {
    const { byText } = rendered('character');
    expect(byText('🧑 Character').getAttribute('aria-pressed')).toBe('true');
    expect(byText('📦 Object').getAttribute('aria-pressed')).toBe('false');
  });
  it('each button calls its handler', () => {
    const { handlers, byText } = rendered('character');
    byText('🏞️ Background').click();
    expect(handlers.onKind).toHaveBeenCalledWith('background');
    byText('↩️ Not right').click();
    expect(handlers.onUndo).toHaveBeenCalledTimes(1);
    byText('🪄 Fix it').click();
    expect(handlers.onFix).toHaveBeenCalledTimes(1);
    byText('🎭 Keep for other comics').click();
    expect(handlers.onKeep).toHaveBeenCalledTimes(1);
  });
  it('pressing the chip it already is does nothing', () => {
    const { handlers, byText } = rendered('object');
    byText('📦 Object').click();
    expect(handlers.onKind).not.toHaveBeenCalled();
  });
  it('no Keep button for an object', () => {
    const { byText } = rendered('object');
    expect(byText('🎭 Keep for other comics')).toBeUndefined();
  });
});
