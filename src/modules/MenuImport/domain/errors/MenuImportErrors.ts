/**
 * Dónde falló el guardado, en posiciones del cuerpo enviado. Solo índices y un motivo genérico:
 * el frontend los traduce a nombres de productos sin ver nada interno del servidor.
 */
export type MenuImportIssue = {
  categoryIndex: number;
  /** `null` cuando el problema es de la categoría y no de un producto. */
  productIndex: number | null;
  field: 'category' | 'name' | 'description' | 'price' | 'products' | 'ingredients';
  reason:
    | 'required'
    | 'too_long'
    | 'invalid_price'
    | 'invalid_quantity'
    | 'too_many'
    | 'not_found'
    | 'rejected';
};

export abstract class MenuImportError extends Error {
  abstract readonly httpStatus: number;
  abstract readonly code: string;
  /** Información segura para el cliente (nunca mensajes de la base de datos). */
  readonly details?: {
    issues?: MenuImportIssue[];
    recipeIndex?: number;
    extraGroupIndex?: number;
    comboIndex?: number;
  };

  protected constructor(message: string) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class MenuImportBusinessNotFoundError extends MenuImportError {
  readonly httpStatus = 404;
  readonly code = 'BUSINESS_NOT_FOUND';
  constructor() {
    super('Business not found');
  }
}

export class MenuImportAccessDeniedError extends MenuImportError {
  readonly httpStatus = 403;
  readonly code = 'BUSINESS_ACCESS_DENIED';
  constructor() {
    super('You do not have access to this business');
  }
}

export class MenuImportMenuNotFoundError extends MenuImportError {
  readonly httpStatus = 404;
  readonly code = 'MENU_NOT_FOUND';
  constructor() {
    super('Menu not found for this business');
  }
}

export class MenuImportCategoryNotFoundError extends MenuImportError {
  readonly httpStatus = 404;
  readonly code = 'MENU_IMPORT_CATEGORY_NOT_FOUND';
  override readonly details: { issues: MenuImportIssue[] };
  constructor(categoryIndex: number) {
    super('One of the selected categories no longer belongs to this menu');
    this.details = {
      issues: [{ categoryIndex, productIndex: null, field: 'category', reason: 'not_found' }],
    };
  }
}

/** Algunos datos enviados no pasan la validación; `details.issues` dice cuáles. */
export class MenuImportInvalidItemsError extends MenuImportError {
  readonly httpStatus = 400;
  readonly code = 'MENU_IMPORT_INVALID_ITEMS';
  override readonly details: { issues: MenuImportIssue[] };
  constructor(issues: MenuImportIssue[]) {
    super('Some categories or products are not valid');
    this.details = { issues };
  }
}

/** La base de datos rechazó los datos de una categoría; no se guardó nada (transacción). */
export class MenuImportCategoryRejectedError extends MenuImportError {
  readonly httpStatus = 422;
  readonly code = 'MENU_IMPORT_CATEGORY_REJECTED';
  override readonly details: { issues: MenuImportIssue[] };
  constructor(categoryIndex: number) {
    super('One of the categories could not be saved');
    this.details = {
      issues: [{ categoryIndex, productIndex: null, field: 'products', reason: 'rejected' }],
    };
  }
}

/** Una receta sugerida no se pudo armar (p. ej. usa un ingrediente que no se envió). */
export class MenuImportRecipeInvalidError extends MenuImportError {
  readonly httpStatus = 400;
  readonly code = 'MENU_IMPORT_RECIPE_INVALID';
  override readonly details: { recipeIndex: number };
  constructor(recipeIndex: number) {
    super('One of the recipes could not be created');
    this.details = { recipeIndex };
  }
}

/** Un grupo de extras no se pudo guardar (producto que no se envió, grupo que ya no existe…). */
export class MenuImportExtraGroupInvalidError extends MenuImportError {
  readonly httpStatus = 400;
  readonly code = 'MENU_IMPORT_EXTRA_GROUP_INVALID';
  override readonly details: { extraGroupIndex: number };
  constructor(extraGroupIndex: number) {
    super('One of the extra groups could not be saved');
    this.details = { extraGroupIndex };
  }
}

/** Un combo no se pudo armar (incluye un producto que no se envió, otro combo…). */
export class MenuImportComboInvalidError extends MenuImportError {
  readonly httpStatus = 400;
  readonly code = 'MENU_IMPORT_COMBO_INVALID';
  override readonly details: { comboIndex: number };
  constructor(comboIndex: number) {
    super('One of the combos could not be saved');
    this.details = { comboIndex };
  }
}

/** Crear los extras dejaría al negocio con más grupos de opciones globales de los permitidos. */
export class MenuImportExtraGroupsLimitError extends MenuImportError {
  readonly httpStatus = 409;
  readonly code = 'MENU_IMPORT_EXTRA_GROUPS_LIMIT';
  constructor(limit: number) {
    super(`A business can have at most ${limit} global option groups`);
  }
}

/** El servidor no tiene configurado un proveedor de IA (falta la API key). */
export class MenuImportNotConfiguredError extends MenuImportError {
  readonly httpStatus = 503;
  readonly code = 'MENU_IMPORT_NOT_CONFIGURED';
  constructor() {
    super('Menu scanning is not available right now');
  }
}

/** El proveedor de IA falló, tardó demasiado o respondió algo que no se pudo leer. */
export class MenuImportExtractionFailedError extends MenuImportError {
  readonly httpStatus = 502;
  readonly code = 'MENU_IMPORT_EXTRACTION_FAILED';
  constructor(message = 'We could not read the menu photos') {
    super(message);
  }
}

/** El proveedor de IA está saturado o se alcanzó la cuota de la cuenta. */
export class MenuImportProviderBusyError extends MenuImportError {
  readonly httpStatus = 503;
  readonly code = 'MENU_IMPORT_PROVIDER_BUSY';
  constructor() {
    super('Menu scanning is busy right now, please try again in a minute');
  }
}

/** Las fotos se leyeron, pero no parecen un menú o no contienen productos legibles. */
export class MenuImportNothingFoundError extends MenuImportError {
  readonly httpStatus = 422;
  readonly code = 'MENU_IMPORT_NOTHING_FOUND';
  constructor() {
    super('No products were found in the photos');
  }
}
