import type {
  ImportCategoryInput,
  ImportComboInput,
  ImportExtraGroupInput,
  ImportIngredientInput,
  ImportRecipeInput,
  MenuImportRepository,
  MenuImportResult,
  MenuImportScope,
} from '../ports/MenuImportRepository.js';

/** Guarda el borrador ya revisado por el dueño: categorías nuevas o existentes y sus productos. */
export class ImportMenuDraft {
  constructor(private readonly repository: MenuImportRepository) {}

  async execute(
    scope: MenuImportScope,
    categories: ImportCategoryInput[],
    ingredients: ImportIngredientInput[] = [],
    recipes: ImportRecipeInput[] = [],
    extraGroups: ImportExtraGroupInput[] = [],
    combos: ImportComboInput[] = [],
  ): Promise<MenuImportResult> {
    await this.repository.assertMenuAccess(scope);
    return this.repository.importCategories(
      scope,
      categories,
      ingredients,
      recipes,
      extraGroups,
      combos,
    );
  }
}
