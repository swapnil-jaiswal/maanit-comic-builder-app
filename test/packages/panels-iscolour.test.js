/**
 * The recognition half of "Panel colour" on its own (finding 5).
 *
 * isColour.js is the module every other file may import safely: colour.js,
 * objects/index.js and ui/shellHint.js all need to know what a panel colour
 * is, but importing the popover module registers a tool as a side effect, and
 * a failure there used to stop src/main.js before package isolation could
 * report it. This file imports isColour.js in a plain node environment (no
 * document) and proves the import alone changes nothing.
 */
import { describe, expect, it } from 'vitest';
import { registry } from '../../src/core/registry.js';
import { createObject } from '../../src/format/comic.js';
import { COLOUR_STROKE_WIDTH, isPanelColour, panelBox } from '../../src/packages/panels/isColour.js';

const PANEL = { id: 'panel_1', x: 40, y: 40, w: 500, h: 700 };

/**
 * A panel colour as the app stores one.
 * @param {{ id: string, x: number, y: number, w: number, h: number }} panel
 * @param {object[]} strokes
 */
function colourObject(panel, strokes) {
  return createObject('drawing', { ...panelBox(panel), locked: true, panelId: panel.id, strokes });
}

describe('panels/isColour', () => {
  it('registers no tool and needs no browser just to be imported', () => {
    expect(typeof globalThis.document).toBe('undefined');
    expect(registry.get('panel-colour')).toBeNull();
    expect(registry.list()).toEqual([]);
  });

  it('recognises our own fill and nothing a child drew', () => {
    const ours = colourObject(PANEL, [{
      color: '#e53935',
      width: COLOUR_STROKE_WIDTH,
      fill: '#e53935',
      points: [0, 0, 1000, 0, 1000, 1000, 0, 1000, 0, 0],
    }]);
    expect(isPanelColour(ours)).toBe(true);
    const drawn = createObject('drawing', {
      locked: true,
      panelId: PANEL.id,
      strokes: [{ color: '#000000', width: 8, points: [0, 0, 900, 0, 900, 900, 0, 0] }],
    });
    expect(isPanelColour(drawn)).toBe(false);
    expect(isPanelColour(null)).toBe(false);
  });
});
