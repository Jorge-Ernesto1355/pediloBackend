import {
  MenuImportNotConfiguredError,
  MenuImportNothingFoundError,
} from '../../domain/errors/MenuImportErrors.js';
import { buildMenuDraft, countDraftProducts, type MenuDraft } from '../../domain/MenuDraft.js';
import type { MenuImage, MenuImageReader } from '../ports/MenuImageReader.js';
import type { MenuImportRepository, MenuImportScope } from '../ports/MenuImportRepository.js';

/**
 * Lee las fotos con IA y devuelve un borrador para revisar. No guarda nada: el dueño corrige el
 * borrador en el panel y luego lo confirma con ImportMenuDraft.
 */
export class ScanMenuImages {
  constructor(
    private readonly repository: MenuImportRepository,
    private readonly reader: MenuImageReader,
  ) {}

  async execute(scope: MenuImportScope, images: MenuImage[]): Promise<MenuDraft> {
    if (!this.reader.isConfigured) throw new MenuImportNotConfiguredError();
    // Antes de gastar en IA: el usuario debe poder administrar este menú.
    await this.repository.assertMenuAccess(scope);

    const [extraction, existingCategories, existingIngredients, existingTemplates, extraGroups] =
      await Promise.all([
        this.reader.read(images),
        this.repository.listMenuCategories(scope.menuId),
        this.repository.listIngredients(scope.businessId),
        this.repository.listRecipeTemplates(scope.businessId),
        this.repository.listGlobalOptionGroups(scope.businessId),
      ]);
    const draft = buildMenuDraft(
      extraction,
      existingCategories,
      existingIngredients,
      existingTemplates,
      extraGroups,
    );
    if (countDraftProducts(draft) === 0) throw new MenuImportNothingFoundError();
    return draft;
  }
}
