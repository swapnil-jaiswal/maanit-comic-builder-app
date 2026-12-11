/**
 * Fix round, PR 58 (FY1) — the wiring of the two call sites.
 *
 * The unit tests cover the behaviour (images-scene-rollback.test.js); these pin
 * where the fixes are wired, because the paste and the tray are browser-only
 * paths (canvas, a real File) that the unit tests cannot drive:
 *
 * 1. Both the single paste (images/index.js) and the tray (batchDialog.js) run
 *    a background's scene through runSceneCommands, never a bare
 *    editor.stack.execute inside the paste's transaction — that bare call is
 *    what let a refused scene undo the picture (all three reviews' blocker).
 * 2. Opus's nit: a picture switched to a background from the paste bar records
 *    no scene. The bar's chips have one handler (changeKind), it takes the
 *    picture out and pastes it again through pasteFromClipboard, and the one
 *    background branch there records the scene before the object goes on the
 *    page — so there is no second, scene-less way for a background to come in.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const paste = read('src/packages/images/index.js');
const tray = read('src/packages/images/batchDialog.js');

describe('a scene is best-effort in both call sites', () => {
  it('the single paste runs its scene commands through runSceneCommands', () => {
    expect(paste).toMatch(/import \{[^}]*runSceneCommands[^}]*\} from '\.\/sceneRecord\.js'/);
    expect(paste).toMatch(/runSceneCommands\(editor\.stack, extra\)/);
  });

  it('the tray runs each background\'s scene commands through runSceneCommands', () => {
    expect(tray).toMatch(/runSceneCommands\(editor\.stack, one\.scene\)/);
  });

  it('neither place executes a scene command bare inside the paste transaction', () => {
    // The old shape: a loop over the scene commands calling execute directly.
    expect(paste).not.toMatch(/for \(const command of (extra|one\.scene)/);
    expect(tray).not.toMatch(/for \(const command of one\.scene/);
  });
});

describe('a picture switched to a background records its scene', () => {
  it('the paste bar has one kind handler, and it re-pastes the picture', () => {
    expect(paste.match(/onKind:/g)).toHaveLength(1);
    expect(paste).toMatch(/onKind: \(kind\) => \{\s*changeKind\(editor, record, kind\)/);
    expect(paste).toMatch(/async function changeKind\([\s\S]*?await pasteFromClipboard\(editor, file, point, kind\);/);
  });

  it('the background branch records the scene before the picture object goes on the page', () => {
    const branch = paste.slice(paste.indexOf("if (kind === 'background')"));
    const scene = branch.indexOf('sceneCommandsFor(comic, entry.hash');
    const object = branch.indexOf('addImageObject(editor, comic, page, entry');
    expect(scene).toBeGreaterThan(-1);
    expect(object).toBeGreaterThan(scene);
  });
});
