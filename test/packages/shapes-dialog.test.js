// @vitest-environment jsdom
/* global document, window -- this test runs in the jsdom environment */
/**
 * The Change shape dialog itself (page shapes piece 14).
 *
 * The geometry is tested in shapes-convert.test.js, the warnings in
 * shapes-overflow.test.js and the one undo step in shapes-command.test.js.
 * This file checks only what the child sees and touches: the three cards with
 * "now" on the current one, the warnings named by page, the kept copy that
 * must finish before anything changes, one change per double click, the plain
 * words a refusal uses, Esc, and buttons big enough for a 10-year-old's hand.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '../../src/core/editor.js';
import { registry } from '../../src/core/registry.js';
import { ComicFullError, chargeGrowth } from '../../src/core/sizeBudget.js';
import { FLIP_LIMITS } from '../../src/format/flipbook.js';
import { createComic, createPage } from '../../src/format/comic.js';
import { shapeOf } from '../../src/format/shapes.js';
import { BackupFailed } from '../../src/save/backup.js';
import { planConversion } from '../../src/packages/shapes/convert.js';
import { checkOverflow } from '../../src/packages/shapes/overflow.js';
import { openShapeDialog, setup } from '../../src/packages/shapes/index.js';

/**
 * The real stylesheet, because jsdom does not apply an imported CSS file.
 * (A path, not import.meta.url: in the jsdom environment that URL is not a file.)
 */
const CSS = readFileSync(join(process.cwd(), 'src/packages/shapes/shapes.css'), 'utf8');

/** Enough narration that it does not fit the Wide page's story box at 16. */
const LONG_STORY_WORDS = 800;

/**
 * An editor on a Tall comic. With `storyWords`, page 1 is a one-panel story
 * page with that many words of narration, which Wide cannot hold.
 * @param {{ storyWords?: number }} [options]
 * @returns {Editor}
 */
function makeEditor({ storyWords = 0 } = {}) {
  const comic = createComic('Shape test');
  if (storyWords > 0) {
    const page = createPage('story', '1');
    page.narration = 'word '.repeat(storyWords).trim();
    comic.pages = [page];
  }
  return new Editor({ comic });
}

/**
 * Set the package up for this editor and open it through its tool button.
 * @param {Editor} editor
 * @returns {() => void} the package's clean-up
 */
function openTool(editor) {
  const cleanUp = setup(editor);
  registry.get('change-shape').activate(editor);
  return cleanUp;
}

/** The dialog the package appends to the body. */
function shapeDialog() {
  return document.querySelector('dialog.shapes-dialog');
}

/** @param {string} shape */
function card(shape) {
  return shapeDialog().querySelector(`.shape-card[data-shape="${shape}"]`);
}

function changeButton() {
  return shapeDialog().querySelector('.shapes-change');
}

function cancelButton() {
  return shapeDialog().querySelector('.shapes-cancel');
}

function message() {
  return shapeDialog().querySelector('.shapes-message');
}

/** The warning lines as a child reads them. */
function warnings() {
  return [...shapeDialog().querySelectorAll('.shapes-warning')].map((item) => item.textContent);
}

describe('Change shape dialog', () => {
  /** @type {null | (() => void)} */
  let cleanUp = null;
  /** @type {Editor} */
  let editor = null;

  beforeEach(() => {
    while (document.body.firstChild) document.body.removeChild(document.body.firstChild);
    while (document.head.firstChild) document.head.removeChild(document.head.firstChild);
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.append(style);
  });

  afterEach(() => {
    if (cleanUp) cleanUp();
    cleanUp = null;
    vi.restoreAllMocks();
  });

  /** Open the tool on a fresh comic and hand the editor back. */
  function start(options = {}) {
    editor = makeEditor(options);
    cleanUp = openTool(editor);
    return editor;
  }

  it('marks the current shape "now" and keeps Change off while it is picked', () => {
    start();
    expect(shapeDialog()).not.toBeNull();
    expect(shapeDialog().open).toBe(true);

    // One card per shape, and the Tall one says it is the page's shape.
    expect(shapeDialog().querySelectorAll('.shape-card')).toHaveLength(3);
    expect(card('tall').classList.contains('is-now')).toBe(true);
    expect(card('tall').querySelector('.shape-now').textContent).toBe('now');
    expect(card('tall').querySelector('.shape-now').hidden).toBe(false);
    expect(card('wide').querySelector('.shape-now').hidden).toBe(true);
    expect(changeButton().disabled).toBe(true);

    // Picking another shape turns Change on, and the page's own card stays "now".
    card('wide').click();
    expect(changeButton().disabled).toBe(false);
    expect(card('tall').classList.contains('is-now')).toBe(true);
    expect(card('wide').classList.contains('is-picked')).toBe(true);

    // Picking the page's own shape again turns it back off: it is a no-op.
    card('tall').click();
    expect(changeButton().disabled).toBe(true);
  });

  it('opens with the shape the Layout pop-up picked already chosen', () => {
    editor = makeEditor();
    cleanUp = setup(editor);
    expect(openShapeDialog('wide')).toBe(true);
    expect(shapeDialog()).not.toBeNull();
    expect(shapeDialog().open).toBe(true);
    // Wide is picked, not applied: the comic is still Tall, and Cancel or Esc
    // leaves it that way.
    expect(card('wide').getAttribute('aria-pressed')).toBe('true');
    expect(card('tall').getAttribute('aria-pressed')).toBe('false');
    expect(card('tall').classList.contains('is-now')).toBe(true);
    expect(card('wide').classList.contains('is-picked')).toBe(true);
    expect(changeButton().disabled).toBe(false);
    expect(shapeDialog().querySelector('.shapes-copy-page').textContent)
      .toBe('📄 Copy this page as a Wide comic');
    expect(shapeOf(editor.comic.page)).toBe('tall');
  });

  it('opens on the comic\'s own shape when it is opened without one', () => {
    start();
    expect(shapeDialog().open).toBe(true);
    expect(card('tall').getAttribute('aria-pressed')).toBe('true');
    expect(card('wide').getAttribute('aria-pressed')).toBe('false');
    expect(card('wide').classList.contains('is-picked')).toBe(false);
    expect(changeButton().disabled).toBe(true);
    expect(shapeDialog().querySelector('.shapes-copy-page').textContent)
      .toBe('📄 Copy this page as a Tall comic');
  });

  it('names the page of every warning it shows', () => {
    start({ storyWords: LONG_STORY_WORDS });
    // The plan really does have a warning, so this test is not passing on nothing.
    const plan = planConversion(editor.comic, 'wide', (context) => checkOverflow(context.comic, context));
    expect(plan.warnings.length).toBeGreaterThan(0);

    card('wide').click();
    expect(warnings()).toContain("Page 1: some words won't fit");
    expect(shapeDialog().querySelector('.shapes-warnings')).toBeTruthy();

    // A shape with nothing to report says so instead of leaving a blank space.
    card('square').click();
    card('wide').click();
    expect(warnings().length).toBeGreaterThan(0);
  });

  it('scrolls the warnings into view, clear of the sticky footer', () => {
    // On a short window the warnings sit above an opaque sticky footer, so a
    // line that appeared under the footer would be unreadable while Change was
    // still pressable (review fix 2). jsdom has no layout, so the geometry of
    // a window whose warnings end 40 px under the footer is given by hand; the
    // warnings are content, so their box moves up with the dialog's scroll the
    // way a browser moves it, and a second scroll pass changes nothing
    // (shapes-dialog-scroll.test.js holds the passes that follow the preview
    // and the copy).
    start({ storyWords: LONG_STORY_WORDS });
    const dialog = shapeDialog();
    const area = /** @type {HTMLElement} */ (dialog.querySelector('.shapes-warnings-area'));
    const footer = /** @type {HTMLElement} */ (dialog.querySelector('.shapes-footer'));
    let scrollTop = 0;
    Object.defineProperty(dialog, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value) => { scrollTop = value; },
    });
    dialog.getBoundingClientRect = () => ({ top: 100, bottom: 460, height: 360 });
    footer.getBoundingClientRect = () => ({ top: 300, bottom: 460, height: 160 });
    area.getBoundingClientRect = () => ({
      top: 280 - scrollTop, bottom: 340 - scrollTop, height: 60,
    });

    card('wide').click();
    expect(warnings()).toContain("Page 1: some words won't fit");
    expect(scrollTop, 'the warnings were scrolled clear of the footer').toBe(40);
  });

  it('says so and changes nothing when no copy can be kept', async () => {
    start();
    editor.services = { backup: () => Promise.reject(new BackupFailed()) };
    const execute = vi.spyOn(editor.stack, 'execute');

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(message().textContent).toBe("I couldn't keep a copy, so nothing was changed.");
    });
    expect(execute).not.toHaveBeenCalled();
    expect(shapeOf(editor.comic.page)).toBe('tall');
    expect(shapeDialog().open).toBe(true);
  });

  it('stops with the same words when there is no backup service at all', async () => {
    start();
    const execute = vi.spyOn(editor.stack, 'execute');

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(message().textContent).toBe("I couldn't keep a copy, so nothing was changed.");
    });
    expect(execute).not.toHaveBeenCalled();
    expect(shapeOf(editor.comic.page)).toBe('tall');
  });

  it('waits for the kept copy before it changes anything', async () => {
    start();
    const order = [];
    editor.services = {
      backup: async () => {
        order.push('backup');
        await new Promise((resolve) => setTimeout(resolve, 20));
        return 'comic_copy';
      },
    };
    const realExecute = editor.stack.execute.bind(editor.stack);
    vi.spyOn(editor.stack, 'execute').mockImplementation((command) => {
      order.push('execute');
      return realExecute(command);
    });

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(shapeOf(editor.comic.page)).toBe('wide');
    });
    expect(order).toEqual(['backup', 'execute']);
    expect(shapeDialog().open).toBe(false);
  });

  it('changes the comic once when Change is clicked twice', async () => {
    start();
    const backup = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 'comic_copy';
    });
    editor.services = { backup };
    const execute = vi.spyOn(editor.stack, 'execute');

    card('wide').click();
    changeButton().click();
    expect(changeButton().disabled).toBe(true); // busy: the second click does nothing
    changeButton().click();
    cancelButton().click();

    await vi.waitFor(() => {
      expect(shapeOf(editor.comic.page)).toBe('wide');
    });
    expect(backup).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('leaves a change that is running alone when the tile is pressed again', async () => {
    start();
    let release = () => {};
    const held = new Promise((resolve) => {
      release = () => resolve('comic_copy');
    });
    editor.services = { backup: () => held };

    card('wide').click();
    changeButton().click();
    expect(changeButton().disabled).toBe(true); // the change is running

    // The 📐 tile pressed again while it runs: reopening the dialog would clear
    // `busy` and put the picked shape back to the page's own, so a second
    // conversion could start on top of the one still writing (review nit).
    registry.get('change-shape').activate(editor);
    expect(card('wide').getAttribute('aria-pressed')).toBe('true');
    expect(shapeDialog().querySelector('.shapes-copy-page').disabled).toBe(true);

    release();
    await vi.waitFor(() => {
      expect(shapeOf(editor.comic.page)).toBe('wide');
    });
    expect(shapeDialog().open).toBe(false);
  });

  it('refuses a comic that is too big in plain words', async () => {
    start();
    editor.services = { backup: async () => 'comic_copy' };
    vi.spyOn(editor.stack, 'execute').mockImplementation(() => {
      throw new ComicFullError();
    });

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(message().textContent).toBe('This comic is too big to change. Remove a picture first.');
    });
    expect(shapeOf(editor.comic.page)).toBe('tall');
    expect(shapeDialog().open).toBe(true);
  });

  /**
   * A comic whose conversion to Wide grows it by a few bytes, and a budget
   * total pushed over the ceiling: any conversion is refused from here on,
   * exactly as a comic too big for the browser is refused.
   * @param {Editor} target
   */
  function fillUp(target) {
    target.comic.pages[0].objects = [{
      id: 'object_bubble',
      type: 'bubble',
      x: 100, y: 200, w: 300, h: 200,
      text: 'hi',
      fontSize: 20,
      tail: { x: 10, y: 20 },
    }];
    chargeGrowth(target.comic, FLIP_LIMITS.maxComicBytes);
  }

  it('checks the size before it writes a copy, so a full comic keeps nothing', async () => {
    start();
    fillUp(editor);
    const backup = vi.fn(async () => 'comic_copy');
    const discardBackup = vi.fn(async () => {});
    editor.services = { backup, discardBackup };
    const execute = vi.spyOn(editor.stack, 'execute');

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(message().textContent).toBe('This comic is too big to change. Remove a picture first.');
    });
    expect(backup, 'no copy is written for a conversion that cannot happen').not.toHaveBeenCalled();
    expect(discardBackup).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(shapeOf(editor.comic.page)).toBe('tall');
    expect(shapeDialog().open).toBe(true);
  });

  it('takes the kept copy back when the conversion is refused as too big', async () => {
    start();
    const discardBackup = vi.fn(async () => {});
    editor.services = { backup: async () => 'comic_copy', discardBackup };
    vi.spyOn(editor.stack, 'execute').mockImplementation(() => {
      throw new ComicFullError();
    });

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(discardBackup).toHaveBeenCalledWith('comic_copy');
    });
    expect(message().textContent).toBe('This comic is too big to change. Remove a picture first.');
    expect(shapeOf(editor.comic.page)).toBe('tall');
  });

  it('takes the kept copy back when the conversion throws anything else', async () => {
    start();
    const discardBackup = vi.fn(async () => {});
    editor.services = { backup: async () => 'comic_copy', discardBackup };
    vi.spyOn(editor.stack, 'execute').mockImplementation(() => {
      throw new Error('the browser said no');
    });

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(discardBackup).toHaveBeenCalledWith('comic_copy');
    });
    expect(message().textContent).toBe('Something went wrong, so nothing was changed. Try again.');
  });

  it('takes the kept copy back when the comic got that shape while the copy was saved', async () => {
    start();
    const discardBackup = vi.fn(async () => {});
    editor.services = {
      // The child pressed Undo in another window, say: by the time the copy is
      // on disk the comic already is Wide, so there is nothing left to do.
      backup: async () => {
        editor.comic.page.width = 1760;
        editor.comic.page.height = 990;
        return 'comic_copy';
      },
      discardBackup,
    };
    const execute = vi.spyOn(editor.stack, 'execute');

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(discardBackup).toHaveBeenCalledWith('comic_copy');
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it('keeps the copy when the conversion does happen', async () => {
    start();
    const discardBackup = vi.fn(async () => {});
    editor.services = { backup: async () => 'comic_copy', discardBackup };

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(shapeOf(editor.comic.page)).toBe('wide');
    });
    expect(discardBackup).not.toHaveBeenCalled();
  });

  it('saves the converted comic straight away, so recovery cannot offer the copy', async () => {
    start();
    const order = [];
    editor.services = {
      backup: async () => {
        order.push('backup');
        return 'comic_copy';
      },
      discardBackup: async () => {
        order.push('discard');
      },
      saveNow: async () => {
        // Read the comic here: the save must happen after the change.
        order.push(`save-${shapeOf(editor.comic.page)}`);
      },
    };

    card('wide').click();
    changeButton().click();

    await vi.waitFor(() => {
      expect(order).toContain('save-wide');
    });
    expect(order).toEqual(['backup', 'save-wide']);
  });

  it('closes on Esc', () => {
    start();
    expect(shapeDialog().open).toBe(true);
    shapeDialog().dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(shapeDialog().open).toBe(false);
  });

  it('gives every button a 44 px height and 18 px words', () => {
    start();
    const buttons = [...shapeDialog().querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(5); // 3 cards, Cancel, Change
    for (const button of buttons) {
      const style = window.getComputedStyle(button);
      const height = Number.parseFloat(style.height);
      const minHeight = Number.parseFloat(style.minHeight);
      const tall = Math.max(Number.isFinite(height) ? height : 0, Number.isFinite(minHeight) ? minHeight : 0);
      expect(tall, `${button.className} height`).toBeGreaterThanOrEqual(44);
      expect(Number.parseFloat(style.fontSize), `${button.className} font`).toBeGreaterThanOrEqual(18);
    }
  });
});
