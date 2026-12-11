import { describe, expect, it } from 'vitest';
import { normalizeItemNote, ORDER_ITEM_NOTE_MAX_LENGTH } from './itemNotes.js';

describe('normalizeItemNote', () => {
  it('trims and collapses spaces', () => {
    expect(normalizeItemNote('  semi   dorado ')).toBe('semi dorado');
  });

  it('turns an empty comment into no comment', () => {
    expect(normalizeItemNote('   ')).toBeNull();
    expect(normalizeItemNote(null)).toBeNull();
  });

  it('keeps undefined so an edited line can preserve its comment', () => {
    expect(normalizeItemNote(undefined)).toBeUndefined();
  });

  it('never stores more than the limit', () => {
    expect(normalizeItemNote('a'.repeat(80))).toHaveLength(ORDER_ITEM_NOTE_MAX_LENGTH);
  });
});
