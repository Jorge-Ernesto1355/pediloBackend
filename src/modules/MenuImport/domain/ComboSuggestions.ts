/**
 * Combos leídos del menú ("Combo 1: hamburguesa + papas + refresco"). El combo es un producto
 * más del borrador, con su precio; aquí solo se sugiere qué productos del mismo borrador
 * incluye. El dueño confirma cada combo y sus productos antes de guardar. Nada de esto toca la
 * base de datos.
 */

import { cleanText, comparisonKey, type DraftCategory } from './MenuDraft.js';
import type { ProductRef } from './RecipeSuggestions.js';

// Mismos límites que el editor de combos del panel (create-combo.schema.ts).
export const COMBO_LIMITS = {
  maxItemsPerCombo: 10,
  maxQuantity: 10,
  itemName: 80,
  maxOptionGroups: 5,
  minChoicesPerGroup: 2,
  maxChoicesPerGroup: 5,
  groupName: 30,
} as const;

export type RawComboItem = { name: string | null; quantity: number | null };

/** Algo que el cliente elige dentro del combo ("Papas: francesa o gajo"). */
export type RawComboChoice = { name: string | null; options: Array<string | null> | null };

/** Lo que trae un combo leído: lo que siempre incluye y lo que el cliente elige. */
export type RawComboContents = { items: RawComboItem[]; choices: RawComboChoice[] };

/** Un combo tal como salió de la lectura, ya con el nombre final de su producto en el borrador. */
export type ComboCandidate = {
  /** `comparisonKey` del nombre de su categoría en el borrador. */
  categoryKey: string;
  productName: string;
  items: RawComboItem[];
  choices?: RawComboChoice[];
};

export type DraftComboItem = {
  /** Como se leyó en el menú ("papas"). */
  name: string;
  quantity: number;
  /** Producto del borrador que coincide; `null` si no se encontró (el dueño elige uno). */
  product: ProductRef | null;
};

export type DraftComboOption = {
  /** Como se leyó en el menú ("gajo"). */
  name: string;
  /** Producto del borrador que coincide; `null` si no se encontró. */
  product: ProductRef | null;
};

/** El cliente elige una de estas opciones al pedir el combo. */
export type DraftComboOptionGroup = {
  name: string;
  options: DraftComboOption[];
};

export type DraftCombo = {
  /** El producto del borrador que es el combo. */
  product: ProductRef;
  items: DraftComboItem[];
  optionGroups: DraftComboOptionGroup[];
};

/**
 * Liga cada combo leído a su producto en el borrador y cada cosa que incluye al producto que
 * mejor coincide. Un combo nunca se incluye a sí mismo ni a otro combo.
 */
export function buildCombos(
  candidates: ComboCandidate[],
  categories: Array<Pick<DraftCategory, 'name' | 'products'>>,
): DraftCombo[] {
  // El nombre final de una categoría compara igual que el leído (se reconoce por esa clave).
  const positions = new Map<string, ProductRef>();
  categories.forEach((category, categoryIndex) =>
    category.products.forEach((product, productIndex) => {
      const key = `${comparisonKey(category.name)}|${comparisonKey(product.name)}`;
      if (!positions.has(key)) positions.set(key, { categoryIndex, productIndex });
    }),
  );

  const found: Array<{ product: ProductRef; items: RawComboItem[]; choices: RawComboChoice[] }> =
    [];
  const comboRefs = new Set<string>();
  for (const candidate of candidates) {
    const ref = positions.get(`${candidate.categoryKey}|${comparisonKey(candidate.productName)}`);
    // Un combo recortado por los límites del borrador, o leído dos veces, se omite.
    if (!ref || comboRefs.has(refKey(ref))) continue;
    comboRefs.add(refKey(ref));
    found.push({ product: ref, items: candidate.items, choices: candidate.choices ?? [] });
  }

  // Lo que un combo puede incluir: cualquier producto del borrador que no sea combo.
  const choices: Choice[] = categories.flatMap((category, categoryIndex) =>
    category.products.flatMap((product, productIndex) => {
      const ref = { categoryIndex, productIndex };
      return comboRefs.has(refKey(ref))
        ? []
        : [{ ref, key: comparisonKey(product.name), loose: looseKey(product.name) }];
    }),
  );

  return found
    .map(({ product, items: rawItems, choices: rawChoices }) => {
      const optionGroups = buildOptionGroups(rawChoices, choices);
      // Lo que el cliente elige no va también como incluido ("papas" y "papas: francesa o gajo").
      const offered = new Set(
        optionGroups.flatMap((group) =>
          group.options.flatMap((option) => (option.product ? [refKey(option.product)] : [])),
        ),
      );
      const items: DraftComboItem[] = [];
      for (const item of rawItems) {
        const name = cleanText(item?.name, COMBO_LIMITS.itemName);
        if (!name) continue;
        const quantity = normalizeQuantity(item.quantity);
        const match = matchProduct(name, choices);
        if (match && offered.has(refKey(match))) continue;
        // El mismo producto dos veces ("taco + taco") suma cantidades en vez de repetirse.
        const same = match
          ? items.find((entry) => entry.product && refKey(entry.product) === refKey(match))
          : undefined;
        if (same) {
          same.quantity = Math.min(COMBO_LIMITS.maxQuantity, same.quantity + quantity);
          continue;
        }
        if (items.length >= COMBO_LIMITS.maxItemsPerCombo) break;
        items.push({ name, quantity, product: match });
      }
      return { product, items, optionGroups };
    })
    .filter((combo) => combo.items.length > 0 || combo.optionGroups.length > 0);
}

/**
 * Grupos de opciones del combo, con los límites del panel: hasta 5 grupos de hasta 5 opciones.
 * Un producto ofrecido en un grupo no se repite en otro.
 */
function buildOptionGroups(raw: RawComboChoice[], choices: Choice[]): DraftComboOptionGroup[] {
  const groups: DraftComboOptionGroup[] = [];
  const used = new Set<string>();
  for (const choice of raw) {
    if (groups.length >= COMBO_LIMITS.maxOptionGroups) break;
    const options: DraftComboOption[] = [];
    const seen = new Set<string>();
    for (const option of choice?.options ?? []) {
      const name = cleanText(option, COMBO_LIMITS.itemName);
      if (!name || seen.has(comparisonKey(name))) continue;
      seen.add(comparisonKey(name));
      const match = matchProduct(name, choices);
      const product = match && !used.has(refKey(match)) ? match : null;
      if (product) used.add(refKey(product));
      options.push({ name, product });
      if (options.length >= COMBO_LIMITS.maxChoicesPerGroup) break;
    }
    // Con una sola opción no hay nada que elegir.
    if (options.length < COMBO_LIMITS.minChoicesPerGroup) {
      options.forEach((option) => option.product && used.delete(refKey(option.product)));
      continue;
    }
    const name =
      cleanText(choice?.name, COMBO_LIMITS.groupName) ??
      cleanText(`Elige ${options[0]!.name}`, COMBO_LIMITS.groupName) ??
      'Elige una opción';
    groups.push({ name, options });
  }
  return groups;
}

type Choice = { ref: ProductRef; key: string; loose: string };

/** Mismo nombre; si no, el nombre sin plurales; si no, el producto cuyo nombre contiene al otro. */
function matchProduct(name: string, choices: Choice[]): ProductRef | null {
  const key = comparisonKey(name);
  const exact = choices.find((choice) => choice.key === key);
  if (exact) return exact.ref;
  const loose = looseKey(name);
  if (!loose) return null;
  const sameLoose = choices.find((choice) => choice.loose === loose);
  if (sameLoose) return sameLoose.ref;
  const contains = choices.filter(
    (choice) => containsWords(choice.loose, loose) || containsWords(loose, choice.loose),
  );
  if (contains.length === 0) return null;
  // El más parecido en largo: "papas" se parece más a "Papas fritas" que a "Papas gajo con queso".
  contains.sort(
    (a, b) => Math.abs(a.loose.length - loose.length) - Math.abs(b.loose.length - loose.length),
  );
  return contains[0]!.ref;
}

/** Sin acentos, sin "s" final ni palabras de relleno: "3 Tacos de pastor" → "taco pastor". */
function looseKey(value: string): string {
  return comparisonKey(value)
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(' ')
    .filter((word) => word && !FILLER_WORDS.has(word) && !/^\d+$/.test(word))
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
    .join(' ');
}

const FILLER_WORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'con',
  'y',
  'un',
  'una',
  'orden',
  'ordenes',
  'porcion',
  'chico',
  'chica',
  'mediano',
  'mediana',
  'grande',
  'regular',
]);

function containsWords(haystack: string, needle: string): boolean {
  if (!needle || !haystack) return false;
  return ` ${haystack} `.includes(` ${needle} `);
}

function normalizeQuantity(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.min(COMBO_LIMITS.maxQuantity, Math.max(1, Math.round(value)));
}

function refKey(ref: ProductRef): string {
  return `${ref.categoryIndex}:${ref.productIndex}`;
}
