import { describe, expect, it } from 'vitest';
import { orderedIds } from './orderedIds.js';

describe('orderedIds', () => {
  it('ordenados como texto quedan en el orden en que se generaron', () => {
    const ids = orderedIds(40, Date.UTC(2026, 11, 13));
    expect(new Set(ids).size).toBe(40);
    expect([...ids].sort()).toEqual(ids);
  });

  it('no repite ids entre dos lotes del mismo milisegundo', () => {
    const now = Date.now();
    const first = orderedIds(5, now);
    const second = orderedIds(5, now);
    expect(first.some((id) => second.includes(id))).toBe(false);
  });

  it('sin filas no genera nada', () => {
    expect(orderedIds(0)).toEqual([]);
  });
});
