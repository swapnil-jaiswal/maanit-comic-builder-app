import { describe, it, expect, vi, beforeEach } from 'vitest';

// C5 builds against C3's stubs: they are mocked here, so this passes before the join.
// Fix round (PR 58): the pending request is claimed by the command's do(), not
// by backgroundSceneCommands — a failed paste must not eat the child's words —
// and a do() that throws gives them back with notePending.
const pending = { comicId: 'c1', words: 'w', mode: 'scene', choice: 'moment', continued: true, camera: 'far', at: 1 };
const takePending = vi.fn(() => pending);
const notePending = vi.fn();
const sceneFields = vi.fn(({ pending: p, photo, now }) => ({ at: new Date(now).toISOString(), ...(p ? { words: p.words } : {}), ...(photo ? { photo: true } : {}) }));
const setSceneCommand = vi.fn((comic, hash, scene) => ({
  label: 'remember scene', kind: 'setScene', hash, scene, do() {}, undo() {},
}));
vi.mock('../../src/packages/aipicture/continuity/pending.js', () => ({ takePending, notePending }));
vi.mock('../../src/packages/aipicture/continuity/scenes.js', () => ({ sceneFields }));
vi.mock('../../src/packages/aipicture/continuity/commands.js', () => ({ setSceneCommand }));

const { backgroundSceneCommands, runSceneCommands } = await import('../../src/packages/images/sceneRecord.js');
const H = '0'.repeat(63) + '1';

describe('backgroundSceneCommands', () => {
  beforeEach(() => {
    takePending.mockClear();
    notePending.mockClear();
    sceneFields.mockClear();
    setSceneCommand.mockClear();
  });
  it('builds one setScene and claims the words only when it is run', () => {
    const cmds = backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/png', now: 0 });
    // Nothing is taken while the command is only being built: the picture may
    // still be refused, and then the words have to be there for the next one.
    expect(takePending).not.toHaveBeenCalled();
    expect(cmds).toHaveLength(1);
    expect(cmds[0].kind).toBe('setScene');
    expect(cmds[0].hash).toBe(H);
    cmds[0].do();
    expect(takePending).toHaveBeenCalledWith('c1', 0);
    expect(sceneFields).toHaveBeenCalledWith({ pending, photo: false, now: 0 });
    expect(setSceneCommand).toHaveBeenCalledWith({ id: 'c1' }, H, { at: new Date(0).toISOString(), words: 'w' });
  });
  it('a JPEG is a photo', () => {
    const cmds = backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/jpeg', now: 0 });
    cmds[0].do();
    expect(sceneFields.mock.calls[0][0].photo).toBe(true);
  });
  it('a batch never claims the words', () => {
    const cmds = backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/png', now: 0, batch: true });
    cmds[0].do();
    expect(takePending).not.toHaveBeenCalled();
    expect(sceneFields.mock.calls[0][0].pending).toBe(null);
  });
  it('the words go back when the scene itself is refused', () => {
    setSceneCommand.mockImplementationOnce((comic, hash, scene) => ({
      label: 'remember scene', kind: 'setScene', hash, scene,
      do() { throw new Error('This comic is full.'); },
      undo() {},
    }));
    const cmds = backgroundSceneCommands({ id: 'c1' }, H, { mime: 'image/png', now: 0 });
    expect(() => cmds[0].do()).toThrow('This comic is full.');
    expect(notePending).toHaveBeenCalledWith(pending);
  });
  it('a scene is best-effort inside the paste: the picture stays, one step', () => {
    const stack = {
      transaction: vi.fn((label, fn) => fn()),
      execute: vi.fn(() => { throw new Error('This comic is full.'); }),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(runSceneCommands(stack, [{ label: 'remember scene', kind: 'setScene', do() {}, undo() {} }])).toBe(0);
    expect(warn).toHaveBeenCalled();
    expect(stack.transaction).toHaveBeenCalledWith('remember scene', expect.any(Function));
    warn.mockRestore();
  });
});
