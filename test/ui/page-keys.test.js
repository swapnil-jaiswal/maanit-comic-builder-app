/**
 * Piece A3b: Page Up / Page Down change pages.
 * Fails today: src/ui/pageKeys.js does not exist yet.
 */
import { describe, it, expect } from 'vitest';
import { pageAfterKey } from '../../src/ui/pageKeys.js';

const IDS = ['p1', 'p2', 'p3'];

describe('pageAfterKey', () => {
  it('Page Down goes to the next page, Page Up to the one before', () => {
    expect(pageAfterKey(IDS, 'p1', 'PageDown')).toBe('p2');
    expect(pageAfterKey(IDS, 'p2', 'PageDown')).toBe('p3');
    expect(pageAfterKey(IDS, 'p3', 'PageUp')).toBe('p2');
    expect(pageAfterKey(IDS, 'p2', 'PageUp')).toBe('p1');
  });
  it('stops at the ends instead of wrapping round', () => {
    expect(pageAfterKey(IDS, 'p3', 'PageDown')).toBeNull();
    expect(pageAfterKey(IDS, 'p1', 'PageUp')).toBeNull();
  });
  it('ignores other keys, unknown pages and empty lists', () => {
    expect(pageAfterKey(IDS, 'p1', 'ArrowDown')).toBeNull();
    expect(pageAfterKey(IDS, 'nope', 'PageDown')).toBeNull();
    expect(pageAfterKey([], 'p1', 'PageDown')).toBeNull();
    expect(pageAfterKey(null, 'p1', 'PageDown')).toBeNull();
  });
});
