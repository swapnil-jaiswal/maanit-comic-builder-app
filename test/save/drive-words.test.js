/**
 * Words shown by the Drive block (src/save/drive/words.js). Node, no DOM.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SAVE_SHORT_LABEL } from '../../src/save/labels.js';
import {
  whenText,
  agoText,
  lastSyncedText,
  progressText,
  driveMessage,
  conflictText,
  OFFLINE_TEXT,
  UNVERIFIED_HINT,
} from '../../src/save/drive/words.js';

const NOW = new Date(2026, 11, 6, 16, 30, 0).getTime(); // local time
const at = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0).toISOString();

describe('times', () => {
  it('says today, yesterday or the date', () => {
    expect(whenText(at(6, 16, 12), NOW)).toMatch(/^today \S/);
    expect(whenText(at(5, 9), NOW)).toMatch(/^yesterday \S/);
    const older = whenText(at(1, 9), NOW);
    expect(older).not.toMatch(/today|yesterday/);
    expect(older).toMatch(/1/);
  });

  it('says how long ago, in plain words', () => {
    expect(agoText(new Date(NOW - 20 * 1000).toISOString(), NOW)).toBe('saved just now');
    expect(agoText(new Date(NOW - 60 * 1000).toISOString(), NOW)).toBe('saved 1 minute ago');
    expect(agoText(new Date(NOW - 5 * 60 * 1000).toISOString(), NOW)).toBe('saved 5 minutes ago');
    expect(agoText(new Date(NOW - 60 * 60 * 1000).toISOString(), NOW)).toBe('saved 1 hour ago');
    expect(agoText(new Date(NOW - 3 * 3600 * 1000).toISOString(), NOW)).toBe('saved 3 hours ago');
    expect(agoText(new Date(NOW - 30 * 3600 * 1000).toISOString(), NOW)).toBe('saved yesterday');
    expect(agoText(new Date(NOW - 3 * 86400 * 1000).toISOString(), NOW)).toBe('saved 3 days ago');
  });
});

describe('the last-synced line', () => {
  const comic = { id: 'c1', updatedAt: '2026-12-06T10:00:00.000Z' };
  it('not on Drive yet', () => expect(lastSyncedText(undefined, comic, NOW)).toBe('Not on Drive yet'));
  it('changed since the last save', () => {
    expect(lastSyncedText({ fileId: 'f', version: 2, updatedAt: '2026-12-06T09:00:00.000Z', syncedAt: at(6, 15) }, comic, NOW)).toBe('Changed since your last Drive save');
  });
  it('saved, with when', () => {
    expect(lastSyncedText({ fileId: 'f', version: 2, updatedAt: comic.updatedAt, syncedAt: at(6, 16, 12) }, comic, NOW)).toMatch(/^Last saved to Drive: today /);
  });
});

describe('messages', () => {
  it('progress in whole 8 MB chunks', () => {
    const chunk = 8 * 1024 * 1024;
    expect(progressText('Saving to', 3 * chunk, 8 * chunk)).toBe('Saving to Drive… 3 of 8');
    expect(progressText('Opening from', 8 * chunk, 8 * chunk)).toBe('Opening from Drive… 8 of 8');
    expect(progressText('Saving to', 0, 8 * chunk)).toBe('Saving to Drive… 0 of 8');
    expect(progressText('Saving to', 0, 0)).toBe('Saving to Drive… 0 of 1');
  });

  it('errors become plain words and never repeat the raw message', () => {
    const err = (code) => Object.assign(new Error('https://www.googleapis.com/upload?upload_id=SECRET'), { code });
    expect(driveMessage(err('auth'))).toBe('Ask a grown-up to connect Drive again.');
    expect(driveMessage(err('offline'))).toBe('No internet. Your comic is still safe on this laptop.');
    expect(driveMessage(err('too-big'))).toMatch(/too big/);
    expect(driveMessage(err('not-found'))).toMatch(/not on Drive/);
    for (const code of ['server', 'bad-reply', undefined]) {
      const text = driveMessage(err(code));
      expect(text).toMatch(/still safe on this laptop/);
      expect(text).not.toMatch(/SECRET|googleapis/);
    }
  });

  it("names the Save button's own words, and never the old \"Save file\"", () => {
    // The words depend on the screen (src/save/ui.js), so the caller hands them
    // in; a child is told to press a button that is really on the page.
    const err = { code: 'too-big' };
    expect(driveMessage(err, '💾 Save a copy')).toBe('This comic is too big for Drive. Use "💾 Save a copy" instead.');
    expect(driveMessage(err, '💾 Save an editable copy')).toBe('This comic is too big for Drive. Use "💾 Save an editable copy" instead.');
    // No caller, no words to quote: the laptop's short label, not "Save file".
    // The words themselves are written once (src/save/labels.js): a copy here
    // would drift the first time they are changed.
    expect(driveMessage(err)).toContain(`"${SAVE_SHORT_LABEL}"`);
    const SOURCE = readFileSync(new URL('../../src/save/drive/words.js', import.meta.url), 'utf8');
    expect(SOURCE).not.toContain('Save file');
  });

  it('the conflict question names the comic', () => {
    const text = conflictText('Space Cats', { modifiedTime: '2026-12-05T10:00:00.000Z' });
    expect(text).toMatch(/^Drive has a newer copy of "Space Cats", saved from another laptop on .+\.$/);
  });

  it('says "another laptop" only when the device id differs', () => {
    const remote = { modifiedTime: '2026-12-05T10:00:00.000Z', appProperties: { deviceId: 'dev-a' } };
    expect(conflictText('Space Cats', remote, 'dev-a')).toContain('another tab on this laptop');
    expect(conflictText('Space Cats', remote, 'dev-a')).not.toContain('another laptop');
    expect(conflictText('Space Cats', remote, 'dev-b')).toContain('saved from another laptop');
    // No device id known (older tests): the safe, more general wording.
    expect(conflictText('Space Cats', remote)).toContain('another laptop');
  });

  it('fixed words', () => {
    expect(OFFLINE_TEXT).toBe('Needs the internet');
    expect(UNVERIFIED_HINT).toMatch(/Continue/);
  });
});
