// @vitest-environment jsdom
/** B4: the start row (charStart.js). Failing first. */
import { beforeEach, describe, expect, it } from 'vitest';
import { buildStartRow, START_TEXT } from '../src/packages/aipicture/charStart.js';
import { addToHistory } from '../src/packages/aipicture/history.js';

function mem() { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }
const btn = (root, text) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
let storage, form, filled;
function row() {
  return buildStartRow({ doc: document, storage, comicId: 'c1', getForm: () => ({ ...form }), setForm: (f) => { form = { ...f }; }, onFilled: () => { filled += 1; } });
}
beforeEach(() => { storage = mem(); filled = 0; form = { who: 'a robot', clothes: 'cape', colours: 'red', pose: 'waving', style: 'cartoon' }; });

describe('start row', () => {
  it('star saves, then Use star fills and calls onFilled', () => {
    const r = row(); document.body.append(r.element);
    expect(btn(r.element, START_TEXT.use)?.hidden ?? true).toBe(true);
    btn(r.element, START_TEXT.keep).click();
    r.refresh();
    expect(btn(r.element, START_TEXT.use).hidden).toBe(false);
    form = { who: '', clothes: '', colours: '', pose: '', style: '' };
    btn(r.element, START_TEXT.use).click();
    expect(form.who).toBe('a robot');
    expect(filled).toBe(1);
  });
  it('Start blank clears this form only', () => {
    const r = row();
    btn(r.element, START_TEXT.blank).click();
    expect(form).toEqual({ who: '', clothes: '', colours: '', pose: '', style: '' });
    expect(filled).toBe(1);
  });
  it('shows up to 3 chips by their who words; a tap fills all five', () => {
    for (const [i, who] of ['a', 'b', 'c', 'd'].entries()) addToHistory(storage, 'c1', { mode: 'character', text: `x${i}`, what: who, character: { who, clothes: 'k', colours: 'blue', pose: 'running', style: 'cute' } }, 1000 + i);
    const r = row();
    const chips = [...r.element.querySelectorAll('[data-chip]')];
    expect(chips.map((c) => c.textContent.trim())).toEqual(['d', 'c', 'b']);
    chips[1].click();
    expect(form).toEqual({ who: 'c', clothes: 'k', colours: 'blue', pose: 'running', style: 'cute' });
  });
  it('refused storage: the star claims no saving', () => {
    storage = { getItem: () => null, setItem: () => { throw new Error('no'); }, removeItem: () => {} };
    const r = row();
    btn(r.element, START_TEXT.keep).click();
    expect(r.element.textContent).toContain(START_TEXT.noSave);
    expect(r.element.textContent).not.toContain(START_TEXT.kept);
  });
  it('forget link is there', () => {
    expect(row().element.textContent).toContain(START_TEXT.forget);
  });
});
