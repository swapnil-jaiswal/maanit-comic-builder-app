/**
 * My cast on Drive, part two: the merge plan (src/save/drive/castPlan.js).
 * Pure functions, so every test is a table of local rows, Drive files and what
 * the last sync saw — no fake Drive and no store needed.
 */
import { describe, it, expect } from 'vitest';
import { CAST_APP, castFileProps, planCastSync, countToSend } from '../../src/save/drive/castPlan.js';

const H = (n) => String(n).padStart(2, '0').repeat(32).slice(0, 64);

/** A row as the store holds it. */
function row(castId, updatedAt, extra = {}) {
  const hash = H(castId);
  return {
    version: 1,
    castId,
    kind: 'character',
    name: `Zap ${castId}`,
    poses: [{ name: 'standing', hash }],
    assets: { [hash]: { mime: 'image/png', width: 40, height: 40 } },
    createdAt: '2026-12-08T09:00:00.000Z',
    updatedAt,
    ...extra,
  };
}

/** A file as Drive lists it. */
function file(castId, updatedAt, extraProps = {}) {
  return {
    fileId: `f-${castId}`,
    appProperties: { app: CAST_APP, castId, kind: 'character', updatedAt, deviceId: 'laptop-b', ...extraProps },
  };
}

/** The actions of one kind, in plan order: the castIds. */
const ids = (plan, type) => plan.filter((a) => a.type === type).map((a) => a.castId);
const types = (plan) => plan.map((a) => a.type);

describe('castFileProps', () => {
  it('names the app, the item, its kind, its time and the laptop', () => {
    const item = row('c1', '2026-12-08T10:00:00.000Z');
    expect(castFileProps(item, 'laptop-a')).toEqual({
      app: 'comic-studio-cast',
      castId: 'c1',
      kind: 'character',
      updatedAt: '2026-12-08T10:00:00.000Z',
      deviceId: 'laptop-a',
    });
    // No laptop given: the key is left off rather than written empty.
    expect(castFileProps(item)).toEqual({ app: 'comic-studio-cast', castId: 'c1', kind: 'character', updatedAt: '2026-12-08T10:00:00.000Z' });
  });
});

describe('planCastSync', () => {
  it('plan uploads a new local item', () => {
    const plan = planCastSync({ local: [row('c1', '2026-12-08T10:00:00.000Z')], remote: [], last: {} });
    expect(types(plan)).toEqual(['upload']);
    expect(plan[0]).toMatchObject({ type: 'upload', castId: 'c1', item: { castId: 'c1' } });
    // A new item has no file yet: the upload makes one.
    expect(plan[0].fileId).toBeUndefined();
  });

  it('plan downloads a new remote item', () => {
    const remote = file('c2', '2026-12-08T10:00:00.000Z');
    const plan = planCastSync({ local: [], remote: [remote], last: {} });
    expect(types(plan)).toEqual(['download']);
    expect(plan[0]).toMatchObject({ type: 'download', castId: 'c2', fileId: 'f-c2' });
    expect(plan[0].remote).toBe(remote);
  });

  it('missing on Drive never deletes local', () => {
    // Everything here was synced before; Drive now answers with nothing at all.
    const local = [row('c1', '2026-12-08T10:00:00.000Z'), row('c2', '2026-12-08T11:00:00.000Z')];
    const last = { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' }, c2: { updatedAt: '2026-12-08T11:00:00.000Z', fileId: 'f-c2' } };
    const plan = planCastSync({ local, remote: [], last });
    // Both are sent again, so Drive gets them back; nothing is ever binned.
    expect(ids(plan, 'upload')).toEqual(['c1', 'c2']);
    expect(plan.some((a) => a.type === 'binLocal' || a.type === 'markRemoved')).toBe(false);
    // The rows themselves are not changed by planning.
    expect(local.map((r) => r.castId)).toEqual(['c1', 'c2']);
    expect(local[0].binnedAt).toBeUndefined();
  });

  it('a remote removedAt bins the local item', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z')],
      remote: [file('c1', '2026-12-08T10:00:00.000Z', { removedAt: '2026-12-08T12:00:00.000Z' })],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(types(plan)).toEqual(['binLocal']);
    expect(plan[0]).toMatchObject({ type: 'binLocal', castId: 'c1', fileId: 'f-c1' });
    // A delete on the other laptop does not bring the item back here:
    // the runner bins it, keeping it restorable for 30 days.
    expect(ids(plan, 'download')).toEqual([]);
    expect(ids(plan, 'upload')).toEqual([]);
  });

  it('a local delete becomes markRemoved, not a Drive delete', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T12:00:00.000Z' })],
      remote: [file('c1', '2026-12-08T10:00:00.000Z')],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(types(plan)).toEqual(['markRemoved']);
    expect(plan[0]).toMatchObject({ type: 'markRemoved', castId: 'c1', fileId: 'f-c1' });
    // Nothing in a plan ever says "delete": Drive keeps the file.
    expect(types(plan).some((t) => /delete|trash|removeFile/.test(t))).toBe(false);
  });

  it('both changed keeps both', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T12:00:00.000Z')],
      remote: [file('c1', '2026-12-08T11:00:00.000Z')],
      // The last sync saw the version before either change.
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(types(plan)).toEqual(['keepBoth']);
    expect(plan[0]).toMatchObject({ type: 'keepBoth', castId: 'c1', fileId: 'f-c1' });
    expect(plan[0].item.updatedAt).toBe('2026-12-08T12:00:00.000Z');
    expect(plan[0].remote.appProperties.updatedAt).toBe('2026-12-08T11:00:00.000Z');
  });

  it('unchanged both sides does nothing', () => {
    const last = { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } };
    expect(planCastSync({ local: [row('c1', '2026-12-08T10:00:00.000Z')], remote: [file('c1', '2026-12-08T10:00:00.000Z')], last })).toEqual([]);
    // And a forgotten last sync over two sides that hold the same version is
    // the same answer, not a duplicate: no last entry, same updatedAt.
    expect(planCastSync({ local: [row('c1', '2026-12-08T10:00:00.000Z')], remote: [file('c1', '2026-12-08T10:00:00.000Z')], last: {} })).toEqual([]);
  });

  it('one side changed uploads or downloads that one side', () => {
    const last = { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } };
    const up = planCastSync({ local: [row('c1', '2026-12-08T11:00:00.000Z')], remote: [file('c1', '2026-12-08T10:00:00.000Z')], last });
    expect(types(up)).toEqual(['upload']);
    expect(up[0]).toMatchObject({ castId: 'c1', fileId: 'f-c1' });
    // An item this laptop has already sent is updated in place, never copied.
    const down = planCastSync({ local: [row('c1', '2026-12-08T10:00:00.000Z')], remote: [file('c1', '2026-12-08T11:00:00.000Z')], last });
    expect(types(down)).toEqual(['download']);
    expect(down[0].fileId).toBe('f-c1');
  });

  it('a binned local item that never reached Drive is not sent', () => {
    const plan = planCastSync({ local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T11:00:00.000Z' })], remote: [], last: {} });
    expect(plan).toEqual([]);
  });

  it('a delete settles once: both sides removed is nothing to do', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T12:00:00.000Z', removedAt: '2026-12-08T12:00:00.000Z' })],
      remote: [file('c1', '2026-12-08T10:00:00.000Z', { removedAt: '2026-12-08T12:00:00.000Z' })],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(plan).toEqual([]);
  });

  it('a file deleted on another laptop is not brought back here when this laptop has no row', () => {
    const plan = planCastSync({ local: [], remote: [file('c1', '2026-12-08T10:00:00.000Z', { removedAt: '2026-12-08T12:00:00.000Z' })], last: {} });
    expect(plan).toEqual([]);
  });

  it('a restored item is sent again, clearing the mark another laptop left', () => {
    // The child took it back out of the bin here: the stamps are gone, and this
    // laptop knows the item was binned because of a Drive mark (last.removed).
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z')],
      remote: [file('c1', '2026-12-08T10:00:00.000Z', { removedAt: '2026-12-08T12:00:00.000Z' })],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1', removed: true } },
    });
    expect(types(plan)).toEqual(['upload']);
    expect(plan[0]).toMatchObject({ type: 'upload', castId: 'c1', fileId: 'f-c1', clearsRemoved: true });
    expect(countToSend(plan)).toBe(1);
  });

  it('a delete this laptop has not seen yet still goes to the bin, not back up', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z')],
      remote: [file('c1', '2026-12-08T10:00:00.000Z', { removedAt: '2026-12-08T12:00:00.000Z' })],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(types(plan)).toEqual(['binLocal']);
  });

  it('an item taken back out of the bin on another laptop comes back out here', () => {
    const plain = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T12:00:00.000Z', removedAt: '2026-12-08T12:00:00.000Z' })],
      remote: [file('c1', '2026-12-08T10:00:00.000Z')],
      // This laptop's own delete went up, and now the mark is gone again.
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1', removed: true } },
    });
    expect(types(plain)).toEqual(['restoreLocal']);
    expect(plain[0]).toMatchObject({ type: 'restoreLocal', castId: 'c1', fileId: 'f-c1' });
    // If the other laptop also changed it, the newer file comes down as well.
    const changed = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T12:00:00.000Z' })],
      remote: [file('c1', '2026-12-08T13:00:00.000Z')],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1', removed: true } },
    });
    expect(types(changed)).toEqual(['restoreLocal', 'download']);
    // Without that record it is still a delete this laptop made: mark, not undo.
    const own = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T12:00:00.000Z' })],
      remote: [file('c1', '2026-12-08T10:00:00.000Z')],
      last: { c1: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c1' } },
    });
    expect(types(own)).toEqual(['markRemoved']);
  });
});

describe('countToSend', () => {
  it('countToSend counts uploads and markRemoved', () => {
    expect(countToSend([])).toBe(0);
    expect(countToSend(undefined)).toBe(0);
    const plan = [
      { type: 'upload', castId: 'c1' },
      { type: 'download', castId: 'c2' },
      { type: 'markRemoved', castId: 'c3' },
      { type: 'binLocal', castId: 'c4' },
      // Both changed ends with the item going up too.
      { type: 'keepBoth', castId: 'c5' },
      { type: 'upload', castId: 'c6' },
    ];
    expect(countToSend(plan)).toBe(4);
  });

  it('counts what a whole plan says, not what was handed in', () => {
    const plan = planCastSync({
      local: [row('c1', '2026-12-08T10:00:00.000Z'), row('c2', '2026-12-08T10:00:00.000Z', { binnedAt: '2026-12-08T11:00:00.000Z' })],
      remote: [file('c2', '2026-12-08T10:00:00.000Z'), file('c3', '2026-12-08T10:00:00.000Z')],
      last: { c1: { updatedAt: '2026-12-08T09:00:00.000Z', fileId: 'f-c1' }, c2: { updatedAt: '2026-12-08T10:00:00.000Z', fileId: 'f-c2' } },
    });
    expect(ids(plan, 'upload')).toEqual(['c1']);
    expect(ids(plan, 'markRemoved')).toEqual(['c2']);
    expect(ids(plan, 'download')).toEqual(['c3']);
    expect(countToSend(plan)).toBe(2);
  });
});
