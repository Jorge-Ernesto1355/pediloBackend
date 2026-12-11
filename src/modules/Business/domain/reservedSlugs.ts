/**
 * Slugs que ningún negocio puede usar.
 *
 * 1. Rutas del frontend que comparten el primer segmento con el menú (pedilo.app/:slug): con
 *    ese slug, el enlace corto del negocio abriría otra página.
 *    - `e`: oferta de entrega para repartidores (/e/:token).
 *    - `entrega`: link personal del repartidor (/entrega/:token).
 *    - `tarjeta`: tarjeta de lealtad del cliente (/tarjeta/:token).
 *    Al agregar una carpeta nueva en `app/` del frontend, agrégala aquí.
 * 2. Nombres que harían pasar un menú por una página oficial de Pedilo ("soporte", "admin").
 *    Cualquier slug que empiece con "pedilo" también se reserva (ver `isReservedBusinessSlug`).
 */
export const RESERVED_BUSINESS_SLUGS: readonly string[] = [
  // Rutas del frontend (carpetas de primer nivel en app/).
  'e',
  'entrega',
  'tarjeta',
  'menu',
  'mesa',
  'api',
  'arco',
  'auth',
  'debug',
  'home',
  'legal',
  'marketing',
  'privacidad',
  'productos-y-contenido',
  'propiedad-intelectual',
  'reset-password',
  'terminos',
  'terminos-restaurantes',
  'verify-email',
  'create-menu',
  'dashboard',
  // Páginas que alguien esperaría que fueran de Pedilo.
  'admin',
  'administrador',
  'administracion',
  'soporte',
  'support',
  'ayuda',
  'help',
  'login',
  'logout',
  'registro',
  'signup',
  'sign-in',
  'sign-up',
  'cuenta',
  'account',
  'perfil',
  'settings',
  'ajustes',
  'seguridad',
  'security',
  'oficial',
  'official',
  'contacto',
  'contact',
  'pagos',
  'payments',
  'facturacion',
  'billing',
  'status',
  'blog',
  'www',
  'app',
  'static',
  'assets',
];

const RESERVED_PREFIX = 'pedilo';

export function isReservedBusinessSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase();
  return RESERVED_BUSINESS_SLUGS.includes(normalized) || normalized.startsWith(RESERVED_PREFIX);
}
