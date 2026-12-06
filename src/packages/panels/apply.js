/**
 * Changing a page's panels and title bar (package "panels", plan A1).
 *
 * One call is one undo step: the page's layout, panels and title bar change
 * together, and objects whose panel no longer exists are let go of their
 * panel at the same time. Pure model code (no DOM, no Fabric.js), so it can
 * be unit tested with a plain Editor.
 */
import { LAYOUTS, LIMITS, newId } from '../../format/comic.js';
import { shapeOf } from '../../format/shapes.js';
import { removeObject, updateObject, updatePage } from '../../core/edits.js';
import { isPanelColour, panelBox } from './colour.js';
import { LAYOUTS_BY_SHAPE, panelsForLayout, reservesStoryText } from './layouts.js';

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * The title bar a new page gets when the child turns it on: "Page <n>".
 * @param {object} comic
 * @param {string} pageId
 * @returns {string}
 */
export function defaultTitleText(comic, pageId) {
  const index = comic.pages.findIndex((p) => p.id === pageId);
  return `Page ${index < 0 ? 1 : index + 1}`;
}

/**
 * Check a title bar and copy it, so the comic never shares objects with the UI.
 * @param {null | { text: string, color: string }} titleBar
 * @returns {null | { text: string, color: string }}
 */
export function normaliseTitleBar(titleBar) {
  if (titleBar === null || titleBar === undefined) return null;
  if (typeof titleBar !== 'object') throw new TypeError('The title bar must be null or an object.');
  const color = String(titleBar.color || '#ffcc00');
  if (!COLOR_RE.test(color)) throw new Error(`"${color}" is not a colour like #ffcc00.`);
  const text = titleBar.text === undefined || titleBar.text === null ? '' : String(titleBar.text);
  return { text: text.slice(0, LIMITS.maxTextLength), color };
}

/**
 * Give a page a new layout: fresh panel ids, the matching frames, and the
 * title bar that was asked for. Objects pointing at panels that are gone get
 * `panelId: null`, because a panel id must exist on the same page.
 *
 * @param {import('../../core/editor.js').Editor} editor
 * @param {string} pageId
 * @param {string} layout  "splash", "1", "2", "3" or "4"
 * @param {undefined | null | { text: string, color: string }} [titleBar]
 *   `undefined` keeps the page's current title bar; `null` turns it off.
 * @returns {string[]} the new panel ids
 */
export function applyLayout(editor, pageId, layout, titleBar) {
  if (!LAYOUTS.includes(layout)) throw new Error(`Unknown layout "${layout}".`);
  const { comic, stack } = editor;
  if (!comic.pages.some((p) => p.id === pageId)) throw new Error(`No page ${pageId}.`);

  const page = /** @type {object} */ (comic.pages.find((p) => p.id === pageId));
  // A page only takes a layout its own shape offers: no "2" on a Wide page,
  // whose two-panel template is w2.
  const offered = LAYOUTS_BY_SHAPE[shapeOf(comic.page)];
  if (!offered.includes(layout)) throw new Error(`A ${shapeOf(comic.page)} page has no "${layout}" layout.`);
  const nextTitleBar = titleBar === undefined ? normaliseTitleBar(page.titleBar) : normaliseTitleBar(titleBar);

  stack.transaction(`layout ${layout}`, () => {
    // Read the page again inside the transaction: it is the live object.
    const live = /** @type {object} */ (comic.pages.find((p) => p.id === pageId));
    const rects = panelsForLayout(layout, comic.page, {
      titleBar: nextTitleBar !== null,
      storyText: reservesStoryText(layout),
    });
    const panels = rects.map((r) => ({ id: newId('panel'), x: r.x, y: r.y, w: r.w, h: r.h }));
    const panelIds = new Set(panels.map((p) => p.id));
    // Panel colours follow their panel: a page's panels get new ids on every
    // layout, so they are handled by position below, not left as orphans.
    const oldPanels = Array.isArray(live.panels) ? live.panels.slice() : [];
    const colours = live.objects.filter((o) => isPanelColour(o));
    const colourIds = new Set(colours.map((o) => o.id));
    const orphanIds = live.objects
      .filter((o) => o.panelId !== null && !panelIds.has(o.panelId) && !colourIds.has(o.id))
      .map((o) => o.id);

    stack.execute(updatePage(comic, pageId, { layout, panels, titleBar: nextTitleBar }, `layout ${layout}`));
    // One command per object, so undo puts every panelId back exactly.
    for (const objectId of orphanIds) {
      stack.execute(updateObject(comic, pageId, objectId, { panelId: null }, 'unpin'));
    }
    for (const colour of colours) {
      const at = oldPanels.findIndex((p) => p.id === colour.panelId);
      const panel = at < 0 ? null : panels[at];
      if (!panel) {
        // Its panel is gone: the colour goes with it, in the same undo step.
        stack.execute(removeObject(comic, pageId, colour.id));
        continue;
      }
      stack.execute(updateObject(comic, pageId, colour.id, { panelId: panel.id, ...panelBox(panel) }, 'fit colour'));
    }
  });

  return /** @type {object[]} */ (comic.pages.find((p) => p.id === pageId)).panels.map((p) => p.id);
}
