import { orderEventHub } from '@/modules/orders/infrastructure/sse/OrderEventHub.js';
import type { TableEvents } from '../../application/ports/TableActivityRepository.js';

/** Avisa al panel por el mismo canal SSE de la comanda. Nunca afecta lo ya guardado. */
export const sseTableEvents: TableEvents = {
  tablesUpdated(businessId, reason, tableIds) {
    setImmediate(() => {
      try {
        orderEventHub.publishTablesUpdated({ businessId, reason, tableIds });
      } catch {
        // El aviso en vivo es de mejor esfuerzo.
      }
    });
  },
};
