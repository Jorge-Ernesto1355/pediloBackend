export type TableRecord = {
  id: string;
  number: number;
  capacity: number;
  qrToken: string;
  qrRotatedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewTable = { number: number; capacity: number; qrToken: string };

export type TablePatch = { number?: number; capacity?: number };

/**
 * Todas las operaciones reciben el restaurante ya resuelto desde la sesión: una mesa de
 * otro restaurante se comporta igual que una que no existe.
 */
export interface TableRepository {
  findOwnerBusinessId(ownerUserId: string): Promise<string | null>;
  /** Mesas activas (no eliminadas), ordenadas por número. */
  list(businessId: string): Promise<TableRecord[]>;
  /** Mesa activa del restaurante; null si no existe, se eliminó o es de otro restaurante. */
  findById(businessId: string, tableId: string): Promise<TableRecord | null>;
  countActive(businessId: string): Promise<number>;
  /** De `numbers`, los que ya usa una mesa activa. */
  findTakenNumbers(businessId: string, numbers: number[]): Promise<number[]>;
  /** Crea todas o ninguna. Si otro proceso tomó un número antes, lanza TableNumberTakenError. */
  create(businessId: string, tables: NewTable[]): Promise<TableRecord[]>;
  /** null si la mesa no existe o no es del restaurante. */
  update(businessId: string, tableId: string, patch: TablePatch): Promise<TableRecord | null>;
  /** Elimina (archiva) la mesa: su QR deja de servir y su número queda libre. */
  archive(businessId: string, tableId: string, now: Date): Promise<boolean>;
  rotateQr(
    businessId: string,
    tableId: string,
    qrToken: string,
    now: Date,
  ): Promise<TableRecord | null>;
}
