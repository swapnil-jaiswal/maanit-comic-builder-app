// @vitest-environment jsdom
/** R6: the first look pick on a plain caption starts with that look's own colours (real looks.js). */
import { describe, it, expect, vi } from 'vitest';
import { mountFancyPanel } from '../src/packages/captions/fancy/panel.js';

const tap = (el, label) => el.querySelector(`button[aria-label="${label}"]`).click();

describe('fancy panel: first look on a plain caption', () => {
  it('Spooky starts green and Cool starts blue, not Hero red', () => {
    const el = document.createElement('div');
    const onChange = vi.fn();
    mountFancyPanel(el, { object: { id: 'o1', type: 'caption' }, onChange });
    tap(el, 'Spooky letters');
    expect(onChange).toHaveBeenLastCalledWith({ fancy: { look: 'spooky', colours: 'green', curve: 1, pop: false } });
    tap(el, 'Cool letters');
    expect(onChange).toHaveBeenLastCalledWith({ fancy: { look: 'cool', colours: 'blue', curve: 0, pop: false } });
  });

  it('a caption that already has a fancy keeps its own colours when the look changes', () => {
    const el = document.createElement('div');
    const onChange = vi.fn();
    mountFancyPanel(el, { object: { id: 'o1', type: 'caption', fancy: { look: 'hero', colours: 'gold', curve: 2, pop: true } }, onChange });
    tap(el, 'Spooky letters');
    expect(onChange).toHaveBeenLastCalledWith({ fancy: { look: 'spooky', colours: 'gold', curve: 2, pop: true } });
  });

  it('a colour tap on a plain caption still starts from the first look', () => {
    const el = document.createElement('div');
    const onChange = vi.fn();
    mountFancyPanel(el, { object: { id: 'o1', type: 'caption' }, onChange });
    tap(el, 'Blue');
    expect(onChange).toHaveBeenLastCalledWith({ fancy: { look: 'hero', colours: 'blue', curve: 1, pop: false } });
  });
});
