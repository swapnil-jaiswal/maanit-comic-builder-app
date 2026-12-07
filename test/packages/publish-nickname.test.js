// @vitest-environment jsdom
/**
 * The Publish box remembers the nickname, so a child does not retype it every
 * time. On a shared laptop that memory must not outlive the box being cleared:
 * emptying it means "not me", and the next publish starts blank.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createComic } from '../../src/format/comic.js';
import { Editor } from '../../src/core/editor.js';

const KEY = 'comic-studio:nickname';

/** jsdom has no modal dialogs: opening one is the attribute it would set. */
if (typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal() { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function close() { this.removeAttribute('open'); };
}

/** Open 🌍 Publish and hand back the parts the test drives. */
async function openPublish() {
  const { registry } = await import('../../src/core/registry.js');
  await import('../../src/packages/publish/index.js');
  const editor = new Editor({ comic: createComic('My Comic') });
  registry.get('publish').activate(editor);
  const dialog = document.querySelector('dialog.publish-dialog');
  const nickname = dialog.querySelectorAll('input.publish-input')[1];
  const make = () => [...dialog.querySelectorAll('button')].find((b) => b.textContent === '📦 Make the zip');
  // A zip made by the test before this one may still be finishing.
  await vi.waitFor(() => expect(make().disabled).toBe(false));
  return { dialog, nickname, make };
}

beforeEach(() => {
  window.localStorage.clear();
  document.querySelectorAll('dialog.publish-dialog').forEach((dialog) => dialog.remove());
});

describe('the remembered nickname', () => {
  it('comes back in the box and is forgotten when the box is cleared', async () => {
    window.localStorage.setItem(KEY, 'MJ');
    const { dialog, nickname, make } = await openPublish();
    expect(nickname.value).toBe('MJ');

    nickname.value = '';
    make().click();
    await vi.waitFor(() => expect(make().disabled).toBe(true)); // the zip is being made

    // Clearing the box was the parent saying "not me": the next visit is blank.
    expect(window.localStorage.getItem(KEY)).toBe(null);
    dialog.remove();
  });

  it('is kept when a nickname is typed in', async () => {
    const { dialog, nickname, make } = await openPublish();
    nickname.value = 'Ana';
    make().click();
    await vi.waitFor(() => expect(window.localStorage.getItem(KEY)).toBe('Ana'));
    dialog.remove();
  });

  it('is cleaned before it is remembered', async () => {
    const { dialog, nickname, make } = await openPublish();
    nickname.value = ' <Ana> ';
    make().click();
    await vi.waitFor(() => expect(window.localStorage.getItem(KEY)).toBe('Ana'));
    dialog.remove();
  });
});
