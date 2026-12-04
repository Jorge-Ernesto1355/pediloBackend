/**
 * Avisos del módulo de horario a otros módulos sin importarlos (evita dependencias circulares).
 * El servicio en mesa se suscribe para rechazar los pedidos por QR pendientes al cerrar.
 */
type ClosedListener = (businessId: string) => void;

const closedListeners = new Set<ClosedListener>();

export const hoursEvents = {
  onClosed(listener: ClosedListener) {
    closedListeners.add(listener);
    return () => closedListeners.delete(listener);
  },
  emitClosed(businessId: string) {
    for (const listener of closedListeners) {
      try {
        listener(businessId);
      } catch {
        // Un suscriptor que falla no afecta el cierre ya guardado.
      }
    }
  },
};
