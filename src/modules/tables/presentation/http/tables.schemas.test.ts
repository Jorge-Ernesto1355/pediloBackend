import { describe, expect, it } from 'vitest';
import {
  createTableSchema,
  createTablesBatchSchema,
  pastSessionsQuerySchema,
  updateTableSchema,
} from './tables.schemas.js';

describe('esquemas de mesas', () => {
  it('acepta una mesa válida', () => {
    expect(createTableSchema.safeParse({ number: 1, capacity: 4 }).success).toBe(true);
  });

  it.each([0, 21, 2.5, '4'])('rechaza la capacidad %s', (capacity) => {
    expect(createTableSchema.safeParse({ number: 1, capacity }).success).toBe(false);
  });

  it('la capacidad es obligatoria', () => {
    expect(createTableSchema.safeParse({ number: 1 }).success).toBe(false);
  });

  it.each([0, 1000, -1])('rechaza el número %s', (number) => {
    expect(createTableSchema.safeParse({ number, capacity: 2 }).success).toBe(false);
  });

  it('rechaza campos desconocidos (el restaurante sale de la sesión)', () => {
    expect(
      createTableSchema.safeParse({ number: 1, capacity: 2, businessId: 'otro' }).success,
    ).toBe(false);
  });

  it('lote: rango ordenado y de máximo 20 mesas', () => {
    expect(createTablesBatchSchema.safeParse({ from: 1, to: 20, capacity: 4 }).success).toBe(true);
    expect(createTablesBatchSchema.safeParse({ from: 1, to: 21, capacity: 4 }).success).toBe(false);
    expect(createTablesBatchSchema.safeParse({ from: 1, to: 2, capacity: 21 }).success).toBe(false);
    expect(createTablesBatchSchema.safeParse({ from: 5, to: 4, capacity: 4 }).success).toBe(false);
    expect(createTablesBatchSchema.safeParse({ from: 1, to: 3 }).success).toBe(false);
  });

  it('editar exige al menos un cambio', () => {
    expect(updateTableSchema.safeParse({}).success).toBe(false);
    expect(updateTableSchema.safeParse({ capacity: 6 }).success).toBe(true);
    expect(updateTableSchema.safeParse({ number: 9 }).success).toBe(true);
  });

  it('"Cuentas anteriores": 10 por página por defecto y como máximo 20', () => {
    expect(pastSessionsQuerySchema.parse({})).toEqual({ limit: 10 });
    expect(pastSessionsQuerySchema.parse({ limit: '5', cursor: 'abc' })).toEqual({
      limit: 5,
      cursor: 'abc',
    });
    expect(pastSessionsQuerySchema.safeParse({ limit: '21' }).success).toBe(false);
    expect(pastSessionsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);
    expect(pastSessionsQuerySchema.safeParse({ page: '2' }).success).toBe(false);
  });
});
