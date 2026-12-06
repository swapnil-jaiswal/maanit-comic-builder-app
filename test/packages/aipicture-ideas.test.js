
import { describe, it, expect } from 'vitest';
import { IDEAS, OBJECT_IDEAS, SCENE_IDEAS } from '../../src/packages/aipicture/ideas.js';
import { MAX_REQUEST, OBJECT_KINDS, buildRequest, describeShape } from '../../src/packages/aipicture/request.js';

/** The words the repo must never say, on any public file. */
const FORBIDDEN = /minecraft|creeper|mojang|enderman|steve|notch|zombie|skeleton|slime|ghast|villager|herobrine|netherite|redstone|diamond-pick/i;

/** The shape a panel or a background is usually asked for. */
const SHAPE = describeShape(1200, 900);

/** Everything a child could read about one idea, as one line. */
const wordsOf = (idea) => [idea.id, idea.emoji, idea.label, idea.what].join(' ');

describe('aipicture ideas', () => {
  it('offers 12 places and 10 things to build', () => {
    expect(SCENE_IDEAS).toHaveLength(12);
    expect(OBJECT_IDEAS).toHaveLength(10);
    expect(IDEAS).toHaveLength(22);
  });

  it('has an id for every idea, each used once', () => {
    const ids = IDEAS.map((idea) => idea.id);
    expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps every label to 20 letters or fewer', () => {
    for (const idea of IDEAS) {
      expect(idea.label.length, idea.id).toBeLessThanOrEqual(20);
      expect(idea.label.trim(), idea.id).toBe(idea.label);
    }
  });

  it('keeps every what to 120 letters or fewer', () => {
    for (const idea of IDEAS) {
      expect(idea.what.length, idea.id).toBeLessThanOrEqual(120);
      expect(idea.what.trim(), idea.id).toBe(idea.what);
    }
  });

  it('names no famous game anywhere', () => {
    for (const idea of IDEAS) expect(FORBIDDEN.test(wordsOf(idea)), idea.id).toBe(false);
  });

  it('asks for a place, or for an object of a real kind', () => {
    const kinds = OBJECT_KINDS.map((kind) => kind.id);
    for (const idea of SCENE_IDEAS) {
      expect(idea.mode, idea.id).toBe('scene');
      expect(idea.kind, idea.id).toBeUndefined();
    }
    for (const idea of OBJECT_IDEAS) {
      expect(idea.mode, idea.id).toBe('object');
      expect(kinds, idea.id).toContain(idea.kind);
    }
  });

  it('builds a request of 1500 letters or fewer for every idea', () => {
    for (const idea of IDEAS) {
      const request = buildRequest({ mode: idea.mode, what: idea.what, kind: idea.kind, shape: SHAPE, style: 'blockworld' });
      expect(request.length, idea.id).toBeLessThanOrEqual(MAX_REQUEST);
      expect(request.toLowerCase(), idea.id).toContain(idea.what.toLowerCase());
    }
  });
});
