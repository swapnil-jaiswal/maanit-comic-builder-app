/**
 * Adding a storyboard's pages to the comic (package "storyboard", plan C2).
 *
 * Everything happens inside one stack.transaction, so undo takes away the
 * whole set of pages at once. The panel layout comes from the panels package,
 * so the storyboard and the Layout tool make exactly the same panels.
 *
 * No DOM and no Fabric.js, so this can be unit tested with a plain Editor.
 */
import { LIMITS, createObject, createPage } from '../../format/comic.js';
import { addObject, addPage } from '../../core/edits.js';
import { applyLayout } from '../panels/apply.js';
import { pagesFromStoryboard } from './plan.js';

/**
 * Make the pages the storyboard plans, after the current page.
 * @param {import('../../core/editor.js').Editor} editor
 * @param {import('./plan.js').Storyboard} board
 * @returns {string[]} the ids of the new pages, in order
 */
export function makeStoryboardPages(editor, board) {
  const { comic, stack } = editor;
  const planned = pagesFromStoryboard(board, comic.page, comic.characters);
  if (planned.length === 0) throw new Error('Type at least one beat first.');
  const total = comic.pages.length + planned.length;
  if (total > LIMITS.maxPages) {
    throw new Error(`That would make ${total} pages, and a comic can have up to ${LIMITS.maxPages}.`);
  }

  const current = comic.pages.findIndex((page) => page.id === editor.currentPageId);
  let index = current < 0 ? comic.pages.length : current + 1;
  const created = [];

  stack.transaction('storyboard', () => {
    for (const plan of planned) {
      const page = createPage('story', plan.layout);
      stack.execute(addPage(comic, page, index));
      index += 1;
      created.push(page.id);
      // applyLayout joins this transaction; titleBar null means "no title bar".
      const panelIds = applyLayout(editor, page.id, plan.layout, null);
      for (const beat of plan.beats) {
        const panelId = panelIds[beat.panelIndex] || null;
        for (const spec of beat.objects) {
          const { type, ...props } = spec;
          const object = createObject(type, { ...props, panelId });
          stack.execute(addObject(comic, page.id, object));
        }
      }
    }
  });

  return created;
}
