// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The drawing bar (wave piece 19): one row of tools and one row of colours,
 * built as real HTML buttons so a child can tap them and a screen reader can
 * read them. The bar holds no drawing state of its own beyond what it shows;
 * every tap is reported to the app through onChange as one small patch.
 *
 * JSDOM does no layout, so `offsetHeight` is always 0 here: the 44 px promise
 * is checked in the CSS string the bar injects, and every button must carry
 * the one class that rule applies to.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DRAWING_BAR_CSS, buildDrawingBar } from '../../src/packages/drawing/bar.js';

/** Build a bar with a recorder for everything it asks the app to change. */
function makeBar(state) {
  const calls = [];
  const bar = buildDrawingBar(document, state, (patch) => calls.push(patch));
  document.body.append(bar);
  return { bar, calls, last: () => calls[calls.length - 1] };
}

/**
 * The button whose label contains `text`.
 * @param {HTMLElement} bar
 * @param {string} text
 * @returns {HTMLButtonElement}
 */
function labelled(bar, text) {
  const found = [...bar.querySelectorAll('button')].find((b) => b.textContent.includes(text));
  if (!found) throw new Error(`no button labelled "${text}"`);
  return found;
}

beforeEach(() => {
  document.body.textContent = '';
  const old = document.getElementById('drawing-bar-style');
  if (old) old.remove();
});

describe('the buttons themselves', () => {
  it('gives every button the 44 px rule and a plain label', () => {
    const { bar } = makeBar({ tool: 'pencil' });
    const buttons = [...bar.querySelectorAll('button')];
    // Row 1 (14 tools) + Shapes ▾ + 24 swatches + Any colour + Keep this
    // colour is well past 40, so a bar that lost its buttons fails here.
    expect(buttons.length).toBeGreaterThan(40);
    for (const button of buttons) {
      expect(button.classList.contains('draw-btn')).toBe(true);
      expect(button.textContent.trim().length).toBeGreaterThan(0);
      expect(button.getAttribute('aria-pressed')).not.toBeNull();
      // Emoji plus words: short enough to read at a glance, no tag soup.
      expect(button.textContent.trim().split(/\s+/).length).toBeLessThan(5);
    }
    // JSDOM reports offsetHeight 0, so the height is checked where it is set.
    expect(DRAWING_BAR_CSS).toMatch(/\.draw-btn\s*\{[^}]*min-height:\s*44px/);
    expect(DRAWING_BAR_CSS).toMatch(/\.draw-btn\s*\{[^}]*font:[^;]*18px/);
    const style = document.getElementById('drawing-bar-style');
    expect(style).not.toBeNull();
    expect(style.textContent).toContain('min-height: 44px');
  });

  it('builds the tool row as one tool per button', () => {
    const { bar, calls, last } = makeBar({ tool: 'pencil' });
    const tools = [
      ['Pencil', 'pencil'],
      ['Brush', 'brush'],
      ['Line', 'line'],
      ['Box', 'rect'],
      ['Circle', 'ellipse'],
      ['Eraser', 'eraser'],
      ['Star', 'star'],
      ['Heart', 'heart'],
      ['Arrow', 'arrow'],
      ['Triangle', 'triangle'],
      ['Polygon', 'polygon'],
      ['Speed lines', 'speedlines'],
      ['Fill', 'fill'],
      ['Pick', 'pick'],
    ];
    for (const [label, id] of tools) {
      labelled(bar, label).click();
      expect(last()).toEqual({ tool: id });
    }
    // One tap is one change, never two.
    expect(calls).toHaveLength(tools.length);
  });

  it('opens the shapes menu and presses the tool it picked', () => {
    const { bar, last } = makeBar({ tool: 'pencil' });
    const menu = bar.querySelector('[data-shapes-menu]');
    expect(menu.hidden).toBe(true);
    const opener = labelled(bar, 'Shapes ▾');
    opener.click();
    expect(menu.hidden).toBe(false);
    labelled(bar, 'Star').click();
    expect(last()).toEqual({ tool: 'star' });
    expect(menu.hidden).toBe(true);
    expect(labelled(bar, 'Star').getAttribute('aria-pressed')).toBe('true');
    expect(labelled(bar, 'Pencil').getAttribute('aria-pressed')).toBe('false');
  });

  it('toggles Mirror', () => {
    const { bar, last } = makeBar({ tool: 'pencil', mirror: false });
    const mirror = labelled(bar, 'Mirror');
    expect(mirror.getAttribute('aria-pressed')).toBe('false');
    mirror.click();
    expect(last()).toEqual({ mirror: true });
    expect(mirror.getAttribute('aria-pressed')).toBe('true');
    mirror.click();
    expect(last()).toEqual({ mirror: false });
    expect(mirror.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('the compact bar', () => {
  it('keeps Any colour and Keep on the tool row, where the tools are', () => {
    const { bar } = makeBar({ tool: 'pencil' });
    const tools = bar.querySelector('.draw-tools');
    expect(tools).not.toBeNull();
    for (const text of ['Any colour', 'Keep this colour']) {
      expect(tools.contains(labelled(bar, text))).toBe(true);
    }
    // The colours row is now only the 24 swatches, so it stays one line.
    const colours = bar.querySelector('.draw-colours');
    expect(colours.contains(labelled(bar, 'Any colour'))).toBe(false);
  });

  it('hides the saved row until there is something saved', () => {
    const empty = makeBar({ tool: 'pencil', savedColours: [] });
    expect(empty.bar.querySelector('[data-saved-colours]').hidden).toBe(true);
    document.body.textContent = '';
    const one = makeBar({ tool: 'pencil', savedColours: ['#1b5e20'] });
    expect(one.bar.querySelector('[data-saved-colours]').hidden).toBe(false);
  });

  it("takes the page strip away while drawing, using the bar's own stylesheet", () => {
    makeBar({ tool: 'pencil' });
    const css = document.getElementById('drawing-bar-style').textContent;
    // The strip (.pages) goes, and its row with it, so the stage gets the room.
    expect(css).toMatch(/body\.drawing-on\s+\.pages\s*\{\s*display:\s*none/);
    expect(css).toMatch(/body\.drawing-on\s*\{[^}]*grid-template-rows:\s*auto\s+1fr\s+0/);
    // The rail is shorter here (the body keeps room for the bar), so its
    // tiles keep their full height and it scrolls instead of squashing them.
    expect(css).toMatch(/body\.drawing-on\s+\.tools\s*\{\s*grid-auto-rows:\s*max-content/);
  });
});

describe('the pen sizes', () => {
  it('offers S, M and L for the pencil and the brush, and for no other tool', () => {
    const { bar, last } = makeBar({ tool: 'pencil' });
    const row = bar.querySelector('[data-pen-sizes]');
    expect(row.hidden).toBe(false);
    const sizes = [...row.querySelectorAll('button')];
    expect(sizes.map((b) => b.dataset.penSize)).toEqual(['S', 'M', 'L']);
    // Today's line is the middle one, so a drawing made before this looks the same.
    expect(row.querySelector('[data-pen-size="M"]').getAttribute('aria-pressed')).toBe('true');

    sizes[2].click();
    expect(last()).toEqual({ penSize: 'L' });
    expect(sizes[2].getAttribute('aria-pressed')).toBe('true');

    labelled(bar, 'Brush').click();
    expect(row.hidden).toBe(false);
    // A size is a way of drawing, not a tool: it stays chosen when the tool changes.
    expect(row.querySelector('[data-pen-size="L"]').getAttribute('aria-pressed')).toBe('true');

    labelled(bar, 'Line').click();
    expect(row.hidden).toBe(true);
    labelled(bar, 'Eraser').click();
    expect(row.hidden).toBe(true);
  });

  it('says which size is on in plain words for a screen reader', () => {
    const { bar } = makeBar({ tool: 'brush' });
    const row = bar.querySelector('[data-pen-sizes]');
    expect(row.querySelector('.draw-label').textContent).toBe('Size');
    expect(row.querySelector('[data-pen-size="M"]').getAttribute('aria-label')).toMatch(/normal/i);
  });
});

describe('the second row', () => {
  it('shows the eraser sizes only for the eraser', () => {
    const { bar, last } = makeBar({ tool: 'pencil' });
    const row = bar.querySelector('[data-eraser-sizes]');
    expect(row.hidden).toBe(true);

    labelled(bar, 'Eraser').click();
    expect(row.hidden).toBe(false);
    const sizes = [...row.querySelectorAll('button')];
    expect(sizes.map((b) => b.dataset.eraserSize)).toEqual(['12', '24', '48']);
    sizes[2].click();
    expect(last()).toEqual({ eraserSize: 48 });
    expect(sizes[2].getAttribute('aria-pressed')).toBe('true');

    labelled(bar, 'Pencil').click();
    expect(row.hidden).toBe(true);
  });

  it('shows the eraser sizes straight away when the eraser is the tool', () => {
    const { bar } = makeBar({ tool: 'eraser', eraserSize: 24 });
    const row = bar.querySelector('[data-eraser-sizes]');
    expect(row.hidden).toBe(false);
    const middle = row.querySelector('[data-eraser-size="24"]');
    expect(middle.getAttribute('aria-pressed')).toBe('true');
  });

  it('offers the 24 palette colours, any colour and the saved row', () => {
    const { bar, last } = makeBar({ tool: 'pencil', color: '#000000' });
    const swatches = [...bar.querySelectorAll('button[data-colour]')];
    expect(swatches).toHaveLength(24);
    expect(swatches[0].dataset.colour).toBe('#000000');
    for (const swatch of swatches) expect(swatch.getAttribute('aria-label')).toBeTruthy();
    swatches[4].click();
    expect(last()).toEqual({ color: swatches[4].dataset.colour });
    expect(swatches[4].getAttribute('aria-pressed')).toBe('true');
    expect(swatches[0].getAttribute('aria-pressed')).toBe('false');

    const any = labelled(bar, 'Any colour');
    expect(any.classList.contains('draw-btn')).toBe(true);
    // The colour input is there for it to open, and is never drawn itself.
    const picker = bar.querySelector('input[type="color"]');
    expect(picker).not.toBeNull();
  });

  it('shows the saved colours in their saved order', () => {
    const saved = ['#1b5e20', '#e53935', '#8e24aa'];
    const { bar, last } = makeBar({ tool: 'pencil', color: '#e53935', savedColours: saved });
    const row = bar.querySelector('[data-saved-colours]');
    const chips = [...row.querySelectorAll('button[data-saved-colour]')];
    expect(chips.map((b) => b.dataset.savedColour)).toEqual(saved);
    chips[0].click();
    expect(last()).toEqual({ color: '#1b5e20' });
    expect(chips[0].getAttribute('aria-pressed')).toBe('true');

    const keep = labelled(bar, 'Keep this colour');
    keep.click();
    expect(last()).toEqual({ keepColour: true });
  });

  it('reports one colour per pick, and nothing for the colour already in use', () => {
    const { bar, calls } = makeBar({ tool: 'pencil', color: '#000000' });
    const picker = /** @type {HTMLInputElement} */ (bar.querySelector('input[type="color"]'));
    expect(picker).not.toBeNull();
    picker.value = '#1b5e20';
    // A real colour input says 'input' while the child drags and 'change' once
    // they let go. Both arriving must still be one colour, one undo step.
    picker.dispatchEvent(new Event('input', { bubbles: true }));
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    expect(calls.filter((p) => 'color' in p)).toEqual([{ color: '#1b5e20' }]);
    // Picking the colour that is already in use is no change at all: an empty
    // patch would leave a do-nothing step on the Undo stack.
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    expect(calls.filter((p) => 'color' in p)).toHaveLength(1);
  });

  it('has an empty saved row when nothing is saved yet', () => {
    const { bar } = makeBar({ tool: 'pencil', savedColours: [] });
    const row = bar.querySelector('[data-saved-colours]');
    expect(row.querySelectorAll('button[data-saved-colour]')).toHaveLength(0);
  });

  it('shows polygon sides only for the polygon', () => {
    const { bar, last } = makeBar({ tool: 'pencil' });
    const row = bar.querySelector('[data-polygon-sides-row]');
    expect(row.hidden).toBe(true);
    labelled(bar, 'Polygon').click();
    expect(row.hidden).toBe(false);
    const eight = row.querySelector('[data-polygon-sides="8"]');
    eight.click();
    expect(last()).toEqual({ polygonSides: 8 });
    expect(eight.getAttribute('aria-pressed')).toBe('true');
  });
});
