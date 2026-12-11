import type { RawMenuExtraction } from '../../domain/MenuDraft.js';

export type MenuImage = {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  data: Buffer;
};

/** Lee fotos de un menú impreso y devuelve categorías y productos tal como aparecen. */
export interface MenuImageReader {
  /** `false` cuando falta la configuración del proveedor (p. ej. la API key). */
  readonly isConfigured: boolean;
  read(images: MenuImage[]): Promise<RawMenuExtraction>;
}
