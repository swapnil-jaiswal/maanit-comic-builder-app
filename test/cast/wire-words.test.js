// @vitest-environment jsdom
/* global document -- this test runs in the jsdom environment */
/**
 * The words of ☁️ Sync My cast, and the one client the page hands to 🎭 My cast.
 *
 * A child's My cast is on the phone and on the laptop, so the line that says
 * where it is safe is about the device, not about the laptop it happens to be
 * running on. The Drive client itself is passed round as a getter, so a token
 * that has gone does not leave a stale "connected" behind.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONNECT_FIRST,
  castDriveApi,
  renderCastSyncButton,
  shareCastDrive,
  summaryText,
} from '../../src/save/drive/castSyncUi.js';

beforeEach(() => {
  shareCastDrive(null);
});

describe('the words of a sync', () => {
  it('says the device, not the laptop', () => {
    const text = summaryText({ sent: 0, received: 0, keptBoth: 0, removed: 0, failed: 1 });
    expect(text).toBe('Drive did not answer. My cast is still safe on this device. Try again in a minute.');
    expect(text).not.toContain('laptop');
  });

  it('counts what happened, and says nothing else', () => {
    expect(summaryText({ sent: 2 })).toBe('My cast: sent 2.');
    expect(summaryText({})).toBe('My cast is the same on both devices ✓');
    expect(summaryText({ received: 1, keptBoth: 2 })).toBe('My cast: got 1 from Drive, 2 kept as two copies.');
  });
});

describe('the Drive client the page shares', () => {
  it('answers with the client only while the getter does', () => {
    expect(castDriveApi()).toBe(null);
    let live = null;
    shareCastDrive(() => live);
    expect(castDriveApi()).toBe(null);
    live = { listByApp: async () => [] };
    expect(castDriveApi()).toBe(live);
    live = null;
    expect(castDriveApi()).toBe(null);
  });
});

describe('the ☁️ button', () => {
  /** A container and the button's own block in it. */
  function make() {
    const box = document.createElement('div');
    document.body.append(box);
    return box;
  }

  it('is not shown until Drive is connected', async () => {
    const box = make();
    const button = renderCastSyncButton(box, { getApi: () => null, castStore: {}, assets: {} });
    const run = box.querySelector('[data-cast-sync-run]');
    expect(run.hidden).toBe(true);
    // The line still says what to do about it, so a child is not left guessing.
    expect(box.querySelector('[data-cast-sync-progress]').textContent).toBe(CONNECT_FIRST);
    expect(button.running()).toBe(false);
  });

  it('is shown, with its approved words, once a grown-up has connected', async () => {
    const box = make();
    renderCastSyncButton(box, { getApi: () => ({ listByApp: async () => [] }), castStore: {}, assets: {} });
    const run = box.querySelector('[data-cast-sync-run]');
    expect(run.hidden).toBe(false);
    expect(run.textContent).toBe('☁️ Sync My cast');
    expect(run.disabled).toBe(false);
  });

  it('hides again when the token has gone', async () => {
    const box = make();
    let api = { listByApp: async () => [] };
    const button = renderCastSyncButton(box, { getApi: () => api, castStore: {}, assets: {} });
    api = null;
    await button.refresh();
    expect(box.querySelector('[data-cast-sync-run]').hidden).toBe(true);
    vi.restoreAllMocks();
  });
});
