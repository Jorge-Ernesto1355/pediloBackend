import { PrismaClient } from '@prisma/client';
import { instrumentPrisma, prismaClientOptions } from '@/shared/observability/queryMetrics.js';

// Fuera de QUERY_METRICS=true (y siempre en producción) es el cliente de siempre.
export const prisma = instrumentPrisma(new PrismaClient(prismaClientOptions()));
