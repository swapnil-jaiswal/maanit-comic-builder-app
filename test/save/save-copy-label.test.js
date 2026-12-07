// @vitest-environment jsdom
/**
 * The words on the backup button (src/save/ui.js).
 *
 * The file the app writes is the editable copy: it can be opened again and
 * changed. On a phone the home-screen app and the browser keep separate
 * comics, so the words matter — a child has to know this is the file to move
 * their comic with (plan choice 5). The id and every test hook stay as they
 * were, so nothing that clicks `#save-file` has to change.
 */
import { describe, it, expect, beforeAll } from 'vitest';

beforeAll(async () => {
  document.body.innerHTML = '<button type="button" id="save-file">💾 Save file</button>';
  // The module renames the button as it loads, before any comic is opened.
  await import('../../src/save/ui.js');
});

describe('the backup button', () => {
  it('says what the file is: an editable copy', async () => {
    const button = document.getElementById('save-file');
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('💾 Save an editable copy');
    // The hook every test and the top bar use is unchanged.
    expect(button.id).toBe('save-file');
  });

  it('is found by its old id, and its label is not a guess', () => {
    const buttons = [...document.querySelectorAll('#save-file')];
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).not.toContain('Save file');
  });
});
