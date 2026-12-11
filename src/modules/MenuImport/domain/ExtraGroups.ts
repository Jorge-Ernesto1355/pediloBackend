/**
 * Extras leídos del menú ("Extra queso $15", un recuadro "Salsas" con precios). No son productos:
 * se agregan a otro producto. En Pedilo son grupos de opciones globales, así que se limpian con
 * los mismos límites que el editor de opciones globales. Nada de esto toca la base de datos.
 */

import { cleanText, comparisonKey, type DraftCategory } from './MenuDraft.js';

// Mismos límites que las rutas de opciones globales (global-option.routes.ts).
export const EXTRA_GROUP_LIMITS = {
  groupName: 40,
  optionName: 40,
  maxOptionsPerGroup: 10,
  /** Grupos globales activos que puede tener un negocio. */
  maxGroups: 10,
  maxPrice: 10_000,
  maxSelections: 10,
} as const;

const FALLBACK_GROUP_NAME = 'Extras';

export type RawExtraOption = { name: string | null; price: number | null };

export type RawExtraGroup = {
  name: string | null;
  /** Nombres de categorías del menú cuyos productos llevan estos extras. */
  appliesTo?: Array<string | null | undefined> | null;
  options?: RawExtraOption[] | null;
};

export type ExistingGlobalOptionGroup = { id: string; name: string; optionNames: string[] };

export type DraftExtraOption = {
  name: string;
  /** `null` si no se leyó; 0 si el menú dice que es gratis. */
  price: number | null;
};

export type DraftExtraGroup = {
  name: string;
  /** Grupo global del negocio con el mismo nombre: los extras nuevos se suman ahí. */
  existingGroupId: string | null;
  /** Opciones que ese grupo ya tiene (no se vuelven a crear). */
  existingOptions: string[];
  /** Posiciones de `MenuDraft.categories` a las que se sugiere asignarlo. */
  categories: number[];
  options: DraftExtraOption[];
};

export function buildExtraGroups(
  raw: RawExtraGroup[] | null | undefined,
  categories: Pick<DraftCategory, 'name'>[],
  existingGroups: ExistingGlobalOptionGroup[] = [],
): DraftExtraGroup[] {
  const categoryIndexes = new Map(
    categories.map((category, index) => [comparisonKey(category.name), index]),
  );
  const existingByKey = new Map(existingGroups.map((group) => [comparisonKey(group.name), group]));
  const groups: DraftExtraGroup[] = [];
  const byKey = new Map<string, DraftExtraGroup>();
  // Grupos existentes que el menú repite: se muestran aunque no traigan extras nuevos, para
  // poder asignarlos a los productos importados.
  const readExisting = new Set<DraftExtraGroup>();

  for (const rawGroup of raw ?? []) {
    const name = cleanName(rawGroup?.name, EXTRA_GROUP_LIMITS.groupName) ?? FALLBACK_GROUP_NAME;
    const key = comparisonKey(name);
    let group = byKey.get(key);
    if (!group) {
      if (groups.length >= EXTRA_GROUP_LIMITS.maxGroups) continue;
      const existing = existingByKey.get(key);
      group = {
        name: existing?.name ?? name,
        existingGroupId: existing?.id ?? null,
        existingOptions: existing?.optionNames ?? [],
        categories: [],
        options: [],
      };
      byKey.set(key, group);
      groups.push(group);
    }
    for (const categoryName of rawGroup?.appliesTo ?? []) {
      if (typeof categoryName !== 'string') continue;
      const index = categoryIndexes.get(comparisonKey(categoryName));
      if (index !== undefined && !group.categories.includes(index)) group.categories.push(index);
    }
    if (addOptions(group, rawGroup?.options ?? [])) readExisting.add(group);
  }

  return groups
    .filter((group) => group.options.length > 0 || readExisting.has(group))
    .map((group) => ({ ...group, categories: group.categories.sort((a, b) => a - b) }));
}

/** Agrega las opciones nuevas; dice si alguna ya estaba en el grupo existente. */
function addOptions(group: DraftExtraGroup, options: RawExtraOption[]): boolean {
  const existingKeys = new Set(group.existingOptions.map(comparisonKey));
  let readExisting = false;
  const taken = new Set([
    ...existingKeys,
    ...group.options.map((option) => comparisonKey(option.name)),
  ]);
  for (const option of options) {
    const name = cleanName(option?.name, EXTRA_GROUP_LIMITS.optionName);
    if (!name) continue;
    const key = comparisonKey(name);
    if (existingKeys.has(key)) {
      readExisting = true;
      continue;
    }
    if (taken.has(key)) {
      // La misma línea en dos fotos: se completa el precio que faltaba.
      const duplicate = group.options.find((item) => comparisonKey(item.name) === key);
      if (duplicate && duplicate.price === null)
        duplicate.price = normalizeExtraPrice(option.price);
      continue;
    }
    if (
      group.existingOptions.length + group.options.length >=
      EXTRA_GROUP_LIMITS.maxOptionsPerGroup
    )
      break;
    taken.add(key);
    group.options.push({ name, price: normalizeExtraPrice(option.price) });
  }
  return readExisting;
}

/** Precio de un extra: 0 es válido (gratis); negativo, enorme o ilegible es `null`. */
export function normalizeExtraPrice(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value * 100) / 100;
  if (rounded < 0 || rounded > EXTRA_GROUP_LIMITS.maxPrice) return null;
  return rounded;
}

/** Como el resto del borrador ("EXTRA QUESO" -> "Extra queso"), con mayúscula inicial. */
function cleanName(value: string | null | undefined, maxLength: number): string | null {
  const name = cleanText(value, maxLength);
  return name ? name.charAt(0).toLocaleUpperCase('es') + name.slice(1) : null;
}
