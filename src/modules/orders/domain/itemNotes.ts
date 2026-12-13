/** Comentario de cocina de un renglón ("semi dorado", "más crudo"). */
export const ORDER_ITEM_NOTE_MAX_LENGTH = 50;

/**
 * Limpia el comentario de un renglón: espacios repetidos fuera, vacío = sin comentario.
 * `undefined` se respeta (al editar un renglón existente significa "conservar el que tenía").
 */
export function normalizeItemNote(note: string | null | undefined): string | null | undefined {
  if (note === undefined) return undefined;
  if (note === null) return null;
  const clean = note.replace(/\s+/g, ' ').trim().slice(0, ORDER_ITEM_NOTE_MAX_LENGTH);
  return clean || null;
}
