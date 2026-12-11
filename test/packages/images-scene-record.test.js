import { describe, it, expect, vi, beforeEach } from 'vitest';

// C5 builds against C3's stubs: they are mocked here, so this passes before the join.
const pending = { comicId: 'c1', words: 'w', mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 1 };
const takePending = vi.fn(() => pending);
const sceneFields = vi.fn(({ pending: p, photo, now }) => ({ at: new Date(now).toISOString(), ...(p ? { words: p.words } : {}), ...(photo ? { photo: true } : {}) }));
const setSceneCommand = vi.fn((comic, hash, scene) => ({ label: 'remember scene', kind: 'setScene', hash, scene, do() {}, undo() {} }));
vi.mock('../../src/packages/aipicture/continuity/pending.js', () => ({ takePending }));
vi.mock('../../src/packages/aipicture/continuity/scenes.js', () => ({ sceneFields }));
vi.mock('../../src/packages/aipicture/continuity/commands.js', () => ({ setSceneCommand }));

const { backgroundSceneCommands } = await import('../../src/packages/images/sceneRecord.js');
const H = '0'.repeat(63) + '1';

describe('backgroundSceneCommands', () => {
  beforeEach(() => { takePending.mockClear(); sceneFields.mockClear(); setSceneCommand.mockClear(); });
  it('takes the pending words for this comic and returns one setScene', () => {
    const cmds = backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/png', now: 0 });
    expect(takePending).toHaveBeenCalledWith('c1', 0);
    expect(sceneFields).toHaveBeenCalledWith({ pending, photo: false, now: 0 });
    expect(cmds).toHaveLength(1);
    expect(cmds[0].kind).toBe('setScene');
    expect(cmds[0].hash).toBe(H);
  });
  it('a JPEG is a photo', () => {
    backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/jpeg', now: 0 });
    expect(sceneFields.mock.calls[0][0].photo).toBe(true);
  });
  it('a batch never claims the words', () => {
    backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/png', now: 0, batch: true });
    expect(takePending).not.toHaveBeenCalled();
    expect(sceneFields.mock.calls[0][0].pending).toBe(null);
  });
});
