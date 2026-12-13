/**
 * Mueve las fotos ya subidas a la carpeta de su negocio en Cloudinary:
 *
 *   businesses/{businessId}/logo
 *   businesses/{businessId}/cover
 *   businesses/{businessId}/products/{productId}
 *
 * Corre contra la base de datos del ambiente que indique DATABASE_URL y con la cuenta de
 * Cloudinary de CLOUDINARY_*. Úsalo con la base del ambiente dueño de esas fotos.
 *
 *   npx tsx src/scripts/moveImagesToBusinessFolders.ts             → solo muestra el plan
 *   (en un servidor ya compilado: node dist/src/scripts/moveImagesToBusinessFolders.js …)
 *   npx tsx src/scripts/moveImagesToBusinessFolders.ts --apply     → copia y actualiza la base
 *   npx tsx src/scripts/moveImagesToBusinessFolders.ts --delete-old --yes
 *        → borra de las carpetas viejas las fotos que esta base ya no usa
 *
 * Copiar primero (en vez de renombrar) mantiene vivas las URLs viejas mientras expiran los
 * cachés (menú público, Redis 15 min, navegadores). El borrado es un paso aparte y explícito.
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import {
  assetFolderOf,
  businessImagePublicId,
  productImagePublicId,
} from '../shared/images/cloudinary-paths.js';

const OLD_ASSET_FOLDERS = ['product-images', 'business-logos', 'business-covers'];
const BLUR = 'e_blur:1000,q_1,w_50';

export type ImageRecord =
  | { kind: 'product'; productId: string; businessId: string; publicId: string; url: string }
  | {
      kind: 'business';
      businessId: string;
      type: 'LOGO' | 'COVER';
      publicId: string;
      url: string;
    };

/** A dónde va una foto; `null` si ya está en la carpeta de su negocio. */
export function targetPublicId(record: ImageRecord): string | null {
  const target =
    record.kind === 'product'
      ? productImagePublicId(record.businessId, record.productId)
      : businessImagePublicId(record.businessId, record.type === 'LOGO' ? 'logo' : 'cover');
  return record.publicId === target ? null : target;
}

export function blurUrlOf(secureUrl: string): string {
  const index = secureUrl.indexOf('/upload/');
  if (index === -1) return secureUrl;
  const at = index + '/upload/'.length;
  return `${secureUrl.slice(0, at)}${BLUR}/${secureUrl.slice(at)}`;
}

async function loadRecords(prisma: PrismaClient): Promise<ImageRecord[]> {
  const products = await prisma.product.findMany({
    where: { imagePublicId: { not: null }, imageUrl: { not: null } },
    select: { id: true, businessId: true, imagePublicId: true, imageUrl: true },
  });
  const businessImages = await prisma.businessImage.findMany({
    select: { businessId: true, type: true, publicId: true, url: true },
  });
  return [
    ...products.map((row) => ({
      kind: 'product' as const,
      productId: row.id,
      businessId: row.businessId,
      publicId: row.imagePublicId!,
      url: row.imageUrl!,
    })),
    ...businessImages.map((row) => ({
      kind: 'business' as const,
      businessId: row.businessId,
      type: row.type as 'LOGO' | 'COVER',
      publicId: row.publicId,
      url: row.url,
    })),
  ];
}

async function copyAndSwitch(prisma: PrismaClient, record: ImageRecord, target: string) {
  const uploaded = await cloudinary.uploader.upload(record.url, {
    public_id: target,
    asset_folder: assetFolderOf(target),
    resource_type: 'image',
    overwrite: true,
  });
  const url = uploaded.secure_url;
  const blurUrl = blurUrlOf(url);
  // Solo si la fila sigue apuntando a la foto vieja (nadie la cambió mientras tanto).
  if (record.kind === 'product') {
    const result = await prisma.product.updateMany({
      where: { id: record.productId, imagePublicId: record.publicId },
      data: { imageUrl: url, imageBlurUrl: blurUrl, imagePublicId: uploaded.public_id },
    });
    return result.count > 0;
  }
  return prisma.$transaction(async (tx) => {
    const result = await tx.businessImage.updateMany({
      where: { businessId: record.businessId, type: record.type, publicId: record.publicId },
      data: { url, blurUrl, publicId: uploaded.public_id },
    });
    if (result.count === 0) return false;
    await tx.business.update({
      where: { id: record.businessId },
      data:
        record.type === 'LOGO'
          ? { logoUrl: url, logoBlurUrl: blurUrl }
          : { coverUrl: url, coverBlurUrl: blurUrl },
    });
    return true;
  });
}

async function deleteUnusedOld(prisma: PrismaClient, confirmed: boolean) {
  const records = await loadRecords(prisma);
  const inUse = new Set(records.map((record) => record.publicId));
  const unused: string[] = [];
  for (const folder of OLD_ASSET_FOLDERS) {
    let cursor: string | undefined;
    do {
      const page = await cloudinary.api.resources_by_asset_folder(folder, {
        max_results: 500,
        next_cursor: cursor,
      });
      for (const asset of page.resources)
        if (!inUse.has(asset.public_id)) unused.push(asset.public_id);
      cursor = page.next_cursor;
    } while (cursor);
  }
  console.log(`Fotos en carpetas viejas que esta base ya no usa: ${unused.length}`);
  for (const id of unused.slice(0, 10)) console.log(`  · ${id}`);
  if (!confirmed) {
    console.log(
      '\nNo se borró nada. Si Cloudinary es solo de este ambiente, repite con --delete-old --yes.\n' +
        'Si otra base (dev/producción) usa esta misma cuenta, NO lo hagas: borrarías sus fotos.',
    );
    return;
  }
  let deleted = 0;
  for (const id of unused) {
    await cloudinary.uploader.destroy(id, { resource_type: 'image', invalidate: true });
    deleted += 1;
  }
  console.log(`Borradas: ${deleted}`);
}

async function main() {
  const args = new Set(process.argv.slice(2));
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  const prisma = new PrismaClient();
  try {
    if (args.has('--delete-old')) return await deleteUnusedOld(prisma, args.has('--yes'));

    const apply = args.has('--apply');
    const records = await loadRecords(prisma);
    const pending = records
      .map((record) => ({ record, target: targetPublicId(record) }))
      .filter((item): item is { record: ImageRecord; target: string } => item.target !== null);
    const businesses = new Set(pending.map((item) => item.record.businessId));
    console.log(
      `${records.length} fotos en la base · ${pending.length} por mover · ${businesses.size} negocios`,
    );
    for (const { record, target } of pending.slice(0, 8))
      console.log(`  ${record.publicId}\n    → ${target}`);
    if (!apply) {
      console.log('\nSimulación: no se cambió nada. Para hacerlo, repite con --apply.');
      return;
    }

    let moved = 0;
    let skipped = 0;
    const failed: string[] = [];
    for (const { record, target } of pending) {
      try {
        if (await copyAndSwitch(prisma, record, target)) moved += 1;
        else skipped += 1;
      } catch (error) {
        const message = (error as { error?: { message?: string } }).error?.message ?? String(error);
        failed.push(`${record.publicId}: ${message}`);
      }
    }
    console.log(
      `\nMovidas: ${moved} · sin cambio (la fila cambió): ${skipped} · fallaron: ${failed.length}`,
    );
    for (const line of failed.slice(0, 20)) console.log(`  ✗ ${line}`);
    console.log(
      '\nLas fotos viejas siguen en su lugar. Cuando pase al menos 1 hora (cachés), corre con\n' +
        '--delete-old para ver cuáles ya no se usan.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (/moveImagesToBusinessFolders\.(ts|js)$/.test(process.argv[1] ?? '')) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
