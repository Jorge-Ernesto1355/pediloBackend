import type { NextFunction, Request, Response } from 'express';
import type { ZodError } from 'zod';
import { isSupportedImageFile } from '@/shared/validation/image-file.js';
import {
  MenuImportComboInvalidError,
  MenuImportError,
  MenuImportExtraGroupInvalidError,
  MenuImportInvalidItemsError,
  MenuImportRecipeInvalidError,
} from '../../domain/errors/MenuImportErrors.js';
import type { MenuImage } from '../../application/ports/MenuImageReader.js';
import type { ScanMenuImages } from '../../application/useCases/ScanMenuImages.js';
import type { ImportMenuDraft } from '../../application/useCases/ImportMenuDraft.js';
import {
  comboIssueIndex,
  extraGroupIssueIndex,
  importMenuDraftSchema,
  menuImportParamsSchema,
  recipeIssueIndex,
  toImportIssues,
} from './menu-import.schemas.js';

const READABLE_TYPES = new Set<MenuImage['mimeType']>(['image/jpeg', 'image/png', 'image/webp']);

export class MenuImportController {
  constructor(
    private readonly scanMenuImages: ScanMenuImages,
    private readonly importMenuDraft: ImportMenuDraft,
  ) {}

  scan = (request: Request, response: Response, next: NextFunction): void => {
    const params = menuImportParamsSchema.safeParse(request.params);
    if (!params.success) return badRequest(response, params.error);
    const files = Array.isArray(request.files) ? request.files : [];
    if (files.length === 0) {
      response.status(400).json({
        error: { code: 'MENU_IMPORT_NO_IMAGES', message: 'Attach at least one photo of the menu' },
      });
      return;
    }
    const images: MenuImage[] = [];
    for (const file of files) {
      const mimeType = file.mimetype as MenuImage['mimeType'];
      if (!READABLE_TYPES.has(mimeType) || !isSupportedImageFile(file)) {
        response.status(400).json({
          error: {
            code: 'MENU_IMPORT_UNSUPPORTED_IMAGE',
            message: 'Photos must be JPG, PNG or WEBP images',
          },
        });
        return;
      }
      images.push({ mimeType, data: file.buffer });
    }

    this.scanMenuImages
      .execute({ ownerUserId: request.user!.id, ...params.data }, images)
      .then((draft) => response.json({ draft }))
      .catch((error: unknown) => this.handleError(response, error, next));
  };

  import = (request: Request, response: Response, next: NextFunction): void => {
    const params = menuImportParamsSchema.safeParse(request.params);
    if (!params.success) return badRequest(response, params.error);
    const body = importMenuDraftSchema.safeParse(request.body);
    if (!body.success) {
      // Si los errores son de productos o categorías concretos, se dice cuáles (solo posiciones).
      const recipeIndex = recipeIssueIndex(body.error.issues);
      if (recipeIndex !== null)
        return this.handleError(
          response,
          new MenuImportRecipeInvalidError(recipeIndex),
          () => undefined,
        );
      const extraGroupIndex = extraGroupIssueIndex(body.error.issues);
      if (extraGroupIndex !== null)
        return this.handleError(
          response,
          new MenuImportExtraGroupInvalidError(extraGroupIndex),
          () => undefined,
        );
      const comboIndex = comboIssueIndex(body.error.issues);
      if (comboIndex !== null)
        return this.handleError(
          response,
          new MenuImportComboInvalidError(comboIndex),
          () => undefined,
        );
      const issues = toImportIssues(body.error.issues);
      if (!issues) return badRequest(response, body.error);
      return this.handleError(response, new MenuImportInvalidItemsError(issues), () => undefined);
    }

    this.importMenuDraft
      .execute(
        { ownerUserId: request.user!.id, ...params.data },
        body.data.categories.map((category) => ({
          existingCategoryId: category.existingCategoryId ?? null,
          name: category.name,
          products: category.products.map((product) => ({
            name: product.name,
            description: product.description,
            price: product.price,
            ingredients: product.ingredients,
          })),
        })),
        body.data.ingredients,
        body.data.recipes,
        body.data.extraGroups,
        body.data.combos,
      )
      .then((result) => response.status(201).json({ result }))
      .catch((error: unknown) => this.handleError(response, error, next));
  };

  private handleError(response: Response, error: unknown, next: NextFunction): void {
    if (error instanceof MenuImportError) {
      response.status(error.httpStatus).json({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      });
      return;
    }
    next(error);
  }
}

function badRequest(response: Response, error: ZodError): void {
  response.status(400).json({
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: error.flatten(),
    },
  });
}
