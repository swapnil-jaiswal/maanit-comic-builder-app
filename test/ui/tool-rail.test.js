// @vitest-environment jsdom
/**
 * The tool rail (src/ui/toolRail.js): one tile per tool, icon over label, and
 * a fade/arrow that appears only when the tiles do not all fit.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToolRail, watchRailScroll } from '../../src/ui/toolRail.js';

const tools = [
  { id: 'bubble', label: 'Bubble', icon: '💬', group: 'add', order: 10 },
  { id: 'ai-picture', label: 'Make with ChatGPT', icon: '✨', group: 'add', order: 44 },
  { id: 'draw', label: 'Draw', icon: '✏️', group: 'draw', order: 10 },
];

function rail() {
  const wrap = document.createElement('div');
  wrap.className = 'tools-wrap';
  const nav = document.createElement('nav');
  nav.className = 'tools';
  const more = document.createElement('button');
  more.className = 'tools-more';
  more.hidden = true;
  wrap.append(nav, more);
  document.body.append(wrap);
  return { wrap, nav, more };
}

/** jsdom reports every size as 0; give the rail the numbers a real one has. */
function size(nav, { content, view, scrollTop = 0 }) {
  Object.defineProperty(nav, 'scrollHeight', { value: content, configurable: true });
  Object.defineProperty(nav, 'clientHeight', { value: view, configurable: true });
  Object.defineProperty(nav, 'scrollTop', { value: scrollTop, configurable: true, writable: true });
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('renderToolRail', () => {
  it('makes one button per tool, keeping the id the specs use', () => {
    const { nav } = rail();
    renderToolRail(nav, tools, { onPick: () => {} });
    const buttons = [...nav.querySelectorAll('button')];
    expect(buttons.map((b) => b.dataset.tool)).toEqual(['bubble', 'ai-picture', 'draw']);
    expect(nav.querySelectorAll('button[data-tool]').length).toBe(3);
  });

  it('puts the icon over the label and keeps the words in one text run', () => {
    const { nav } = rail();
    renderToolRail(nav, tools, { onPick: () => {} });
    const chatgpt = nav.querySelector('[data-tool="ai-picture"]');
    const icon = chatgpt.querySelector('.tool-icon');
    const label = chatgpt.querySelector('.tool-label');
    expect(icon.textContent.trim()).toBe('✨');
    expect(label.textContent).toBe('Make with ChatGPT');
    // Existing specs read the button's text as one line: "✨ Make with ChatGPT".
    expect(chatgpt.textContent).toBe('✨ Make with ChatGPT');
  });

  it('marks only the active tool as pressed', () => {
    const { nav } = rail();
    renderToolRail(nav, tools, { activeId: 'draw', onPick: () => {} });
    const pressed = [...nav.querySelectorAll('button')].filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((b) => b.dataset.tool)).toEqual(['draw']);
  });

  it('runs a tool when its tile is clicked', () => {
    const { nav } = rail();
    const onPick = vi.fn();
    renderToolRail(nav, tools, { onPick });
    nav.querySelector('[data-tool="bubble"]').click();
    expect(onPick).toHaveBeenCalledWith(tools[0]);
  });

  it('keeps the shortcut in the tooltip', () => {
    const { nav } = rail();
    renderToolRail(nav, [{ ...tools[2], shortcut: 'd' }], { onPick: () => {} });
    expect(nav.querySelector('[data-tool="draw"]').title).toBe('Shortcut: D');
  });
});

describe('watchRailScroll', () => {
  it('shows the fade and the arrow only when the tiles do not fit', () => {
    const { wrap, nav, more } = rail();
    const watcher = watchRailScroll(wrap, nav, more);
    size(nav, { content: 400, view: 400 });
    watcher.update();
    expect(wrap.classList.contains('is-scrollable')).toBe(false);
    expect(more.hidden).toBe(true);

    size(nav, { content: 700, view: 400 });
    watcher.update();
    expect(wrap.classList.contains('is-scrollable')).toBe(true);
    expect(more.hidden).toBe(false);
  });

  it('hides the arrow once the last tile is in view', () => {
    const { wrap, nav, more } = rail();
    const watcher = watchRailScroll(wrap, nav, more);
    size(nav, { content: 700, view: 400, scrollTop: 300 });
    watcher.update();
    expect(wrap.classList.contains('is-scrollable')).toBe(true);
    expect(more.hidden).toBe(true);
  });

  it('scrolls the rail down when the arrow is pressed', () => {
    const { nav, more } = rail();
    const scrolled = [];
    nav.scrollBy = (options) => scrolled.push(options);
    watchRailScroll(document.querySelector('.tools-wrap'), nav, more);
    size(nav, { content: 700, view: 400 });
    more.hidden = false;
    more.click();
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0].top).toBeGreaterThan(0);
  });
});
