/**
 * Forma de la URL pública de un negocio (pedilo.app/:slug): solo minúsculas sin acentos, números
 * y guiones sueltos entre palabras. Nada de espacios, "_", mayúsculas, puntos, barras ni
 * caracteres que se parezcan a otros (homógrafos). La misma regla vale al crear, al cambiar y en
 * el formulario del frontend.
 */
export const BUSINESS_SLUG_MIN_LENGTH = 5;
export const BUSINESS_SLUG_MAX_LENGTH = 40;
/**
 * Cuántas veces puede un negocio cambiar su URL. Cada URL anterior queda apartada para él (sus QR
 * impresos la siguen usando), así que sin tope una cuenta podría ir acaparando URLs. Volver a una
 * URL propia anterior también cuenta como cambio.
 */
export const MAX_SLUG_CHANGES = 3;

/**
 * Una URL anterior sigue apartada para su negocio mientras alguien la visite: tras estos días sin
 * visitas, otro negocio la puede tomar. Hasta que alguien la tome, sigue abriendo el menú anterior.
 * (Los QR de Pedilo usan un código fijo, no la URL: no dependen de esto.)
 */
export const SLUG_RELEASE_AFTER_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Fecha a partir de la cual una URL anterior sin visitas queda libre. */
export function slugReleaseCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() - SLUG_RELEASE_AFTER_DAYS * DAY_MS);
}
export const BUSINESS_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidBusinessSlug(slug: string): boolean {
  return (
    slug.length >= BUSINESS_SLUG_MIN_LENGTH &&
    slug.length <= BUSINESS_SLUG_MAX_LENGTH &&
    BUSINESS_SLUG_PATTERN.test(slug)
  );
}

/** "Taquería El Güero" → "taqueria-el-guero". Puede quedar inválido (muy corto o vacío). */
export function slugifyBusinessName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, BUSINESS_SLUG_MAX_LENGTH)
    .replace(/-+$/g, '');
}

/**
 * Caracteres de control e invisibles: saltos de línea, tabuladores, el que invierte la
 * dirección del texto (U+202E), espacios de ancho cero, etc. En un nombre sirven para disfrazar
 * cómo se ve (en el menú o en el mensaje de WhatsApp), nunca para algo legítimo. Se permite
 * U+200D, que une emojis compuestos (👨‍🍳) y no oculta ni invierte texto.
 */
export const HIDDEN_CHARACTERS = /(?!‍)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Igual que `HIDDEN_CHARACTERS`, pero permite saltos de línea (descripciones de varias líneas). */
export const HIDDEN_CHARACTERS_EXCEPT_NEWLINE = /(?![\n\r‍])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
