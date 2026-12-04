// Catálogo de logros del negocio. Cada logro es una meta (threshold) sobre una métrica que
// se calcula con datos reales (pedidos, ventas, clientes, entregas, sellos…). El texto vive
// aquí para que la libreta, la celebración y la imagen para compartir digan lo mismo.

export const ACHIEVEMENT_METRICS = [
  'orders',
  'sales',
  'returningCustomers',
  'linkOrders',
  'weeklyStreak',
  'uniqueCustomers',
  'topCustomerOrders',
  'menuVisits',
  'deliveries',
  'loyaltyStamps',
  'loyaltyRedemptions',
  'tableOrders',
  'yearsOnPedilo',
] as const;

export type AchievementMetric = (typeof ACHIEVEMENT_METRICS)[number];

export type AchievementTrackKey =
  'orders' | 'sales' | 'returning' | 'link' | 'streak' | 'customers' | 'fan' | 'menu' | 'moments';

export interface AchievementUnit {
  /** "1 pedido". */
  singular: string;
  /** "3 pedidos". */
  plural: string;
  /** Las ventas se muestran como dinero. */
  kind: 'count' | 'money';
}

export interface AchievementDefinition {
  key: string;
  track: AchievementTrackKey;
  metric: AchievementMetric;
  threshold: number;
  title: string;
  description: string;
}

export interface AchievementTrackDefinition {
  key: AchievementTrackKey;
  title: string;
  description: string;
  /** Unidad de la métrica; los "momentos" mezclan métricas y no tienen una sola. */
  unit: AchievementUnit | null;
}

const pedidos: AchievementUnit = { singular: 'pedido', plural: 'pedidos', kind: 'count' };

export const ACHIEVEMENT_TRACKS: readonly AchievementTrackDefinition[] = [
  {
    key: 'orders',
    title: 'Pedidos',
    description: 'Cada pedido que tu cocina sacó adelante.',
    unit: pedidos,
  },
  {
    key: 'sales',
    title: 'Ventas',
    description: 'Lo que has vendido con Pedilo, sin contar cancelados.',
    unit: { singular: 'peso', plural: 'pesos', kind: 'money' },
  },
  {
    key: 'returning',
    title: 'Clientes que regresan',
    description: 'Clientes que ya te pidieron más de una vez.',
    unit: { singular: 'cliente que regresó', plural: 'clientes que regresaron', kind: 'count' },
  },
  {
    key: 'link',
    title: 'Tu menú trabaja solo',
    description: 'Pedidos que tus clientes armaron solos desde tu link o el QR de una mesa.',
    unit: pedidos,
  },
  {
    key: 'streak',
    title: 'Constancia',
    description: 'Semanas seguidas recibiendo pedidos. Cerrar algún día no rompe la racha.',
    unit: { singular: 'semana seguida', plural: 'semanas seguidas', kind: 'count' },
  },
  {
    key: 'customers',
    title: 'Clientes',
    description: 'Personas distintas que ya te pidieron, contadas por su número.',
    unit: { singular: 'cliente', plural: 'clientes', kind: 'count' },
  },
  {
    key: 'fan',
    title: 'Tu cliente más fiel',
    description: 'Los pedidos de la persona que más veces te ha elegido.',
    unit: pedidos,
  },
  {
    key: 'menu',
    title: 'Tu vitrina',
    description: 'Visitas a tu menú en línea.',
    unit: { singular: 'visita', plural: 'visitas', kind: 'count' },
  },
  {
    key: 'moments',
    title: 'Momentos clave',
    description: 'Primeras veces que vale la pena recordar.',
    unit: null,
  },
];

export const ACHIEVEMENTS: readonly AchievementDefinition[] = [
  // Pedidos
  {
    key: 'orders.1',
    track: 'orders',
    metric: 'orders',
    threshold: 1,
    title: 'La primera comanda',
    description:
      'Alguien eligió tu cocina por primera vez. Todo negocio grande empezó con un pedido así.',
  },
  {
    key: 'orders.10',
    track: 'orders',
    metric: 'orders',
    threshold: 10,
    title: 'Ya hay clientela',
    description: 'Diez pedidos. Ya no es suerte: la gente te está buscando.',
  },
  {
    key: 'orders.50',
    track: 'orders',
    metric: 'orders',
    threshold: 50,
    title: 'Medio centenar',
    description: '50 pedidos. Tu cocina ya agarró ritmo propio.',
  },
  {
    key: 'orders.100',
    track: 'orders',
    metric: 'orders',
    threshold: 100,
    title: 'Cien comandas',
    description: 'Cien veces alguien te escogió. Eso ya es una clientela de verdad.',
  },
  {
    key: 'orders.250',
    track: 'orders',
    metric: 'orders',
    threshold: 250,
    title: 'Cocina en ritmo',
    description: '250 pedidos. A estas alturas te sabes de memoria lo que más te piden.',
  },
  {
    key: 'orders.500',
    track: 'orders',
    metric: 'orders',
    threshold: 500,
    title: 'De boca en boca',
    description: '500 pedidos. Tu nombre ya se recomienda solo.',
  },
  {
    key: 'orders.1000',
    track: 'orders',
    metric: 'orders',
    threshold: 1000,
    title: 'Mil comandas',
    description: 'Mil pedidos salieron de tu cocina. Esto ya es un negocio en forma.',
  },
  {
    key: 'orders.2500',
    track: 'orders',
    metric: 'orders',
    threshold: 2500,
    title: 'La cocina no para',
    description: '2,500 pedidos. Tu equipo ya trabaja como reloj.',
  },
  {
    key: 'orders.5000',
    track: 'orders',
    metric: 'orders',
    threshold: 5000,
    title: 'Punto de referencia',
    description: '5,000 pedidos. En tu zona ya eres el lugar al que todos mandan.',
  },
  {
    key: 'orders.10000',
    track: 'orders',
    metric: 'orders',
    threshold: 10000,
    title: 'Diez mil',
    description: '10,000 pedidos. Una cifra para contarla con orgullo.',
  },

  // Ventas
  {
    key: 'sales.1000',
    track: 'sales',
    metric: 'sales',
    threshold: 1000,
    title: 'Los primeros mil',
    description:
      'Tus primeros $1,000 vendidos con Pedilo. Para el gas, la renta o el siguiente surtido.',
  },
  {
    key: 'sales.5000',
    track: 'sales',
    metric: 'sales',
    threshold: 5000,
    title: 'La caja suena',
    description: '$5,000 en ventas. Ya entra dinero seguido.',
  },
  {
    key: 'sales.10000',
    track: 'sales',
    metric: 'sales',
    threshold: 10000,
    title: 'Ingreso de verdad',
    description: '$10,000 vendidos. Lo que empezó como prueba ya es ingreso.',
  },
  {
    key: 'sales.25000',
    track: 'sales',
    metric: 'sales',
    threshold: 25000,
    title: 'Negocio en serio',
    description: '$25,000 en ventas. Esto ya no es un pasatiempo.',
  },
  {
    key: 'sales.50000',
    track: 'sales',
    metric: 'sales',
    threshold: 50000,
    title: 'Medio camino',
    description: '$50,000 vendidos. Vas a la mitad del camino a las seis cifras.',
  },
  {
    key: 'sales.100000',
    track: 'sales',
    metric: 'sales',
    threshold: 100000,
    title: 'Seis cifras',
    description: '$100,000 en ventas. Tu negocio ya habla en seis cifras.',
  },
  {
    key: 'sales.250000',
    track: 'sales',
    metric: 'sales',
    threshold: 250000,
    title: 'Cuarto de millón',
    description: '$250,000 vendidos, y cada peso salió de tu cocina.',
  },
  {
    key: 'sales.500000',
    track: 'sales',
    metric: 'sales',
    threshold: 500000,
    title: 'Medio millón',
    description: '$500,000. Ya vas a la mitad de tu primer millón.',
  },
  {
    key: 'sales.1000000',
    track: 'sales',
    metric: 'sales',
    threshold: 1000000,
    title: 'El primer millón',
    description: 'Un millón de pesos vendidos con Pedilo. Esto se enmarca.',
  },

  // Clientes que regresan
  {
    key: 'returning.1',
    track: 'returning',
    metric: 'returningCustomers',
    threshold: 1,
    title: 'Volvió',
    description: 'Un cliente te pidió por segunda vez. Lo que hiciste la primera vez funcionó.',
  },
  {
    key: 'returning.10',
    track: 'returning',
    metric: 'returningCustomers',
    threshold: 10,
    title: 'Clientes de casa',
    description: '10 clientes ya repitieron. Ya hay gente que te pide a ti y no a otro.',
  },
  {
    key: 'returning.25',
    track: 'returning',
    metric: 'returningCustomers',
    threshold: 25,
    title: 'Los de siempre',
    description: '25 clientes regresaron. Seguro ya te saben el menú mejor que tú.',
  },
  {
    key: 'returning.50',
    track: 'returning',
    metric: 'returningCustomers',
    threshold: 50,
    title: 'Clientela fiel',
    description: '50 clientes que repiten. Una base así sostiene un negocio.',
  },
  {
    key: 'returning.100',
    track: 'returning',
    metric: 'returningCustomers',
    threshold: 100,
    title: 'Tu gente',
    description: '100 clientes regresaron al menos una vez. Esa ya es tu comunidad.',
  },

  // Pedidos que llegan solos (link público o QR de mesa)
  {
    key: 'link.1',
    track: 'link',
    metric: 'linkOrders',
    threshold: 1,
    title: 'Llegó solito',
    description:
      'Un cliente abrió tu menú y pidió sin que escribieras nada. Así se siente que el link trabaje por ti.',
  },
  {
    key: 'link.25',
    track: 'link',
    metric: 'linkOrders',
    threshold: 25,
    title: 'Sin dictar',
    description: '25 pedidos llegaron ya armados, sin errores de dictado ni audios de dos minutos.',
  },
  {
    key: 'link.100',
    track: 'link',
    metric: 'linkOrders',
    threshold: 100,
    title: 'Menos chat, más cocina',
    description: '100 pedidos sin ir y venir de mensajes. Cuenta el tiempo que te ahorraste.',
  },
  {
    key: 'link.500',
    track: 'link',
    metric: 'linkOrders',
    threshold: 500,
    title: 'Piloto automático',
    description: '500 pedidos llegaron solos. Tu menú atiende mientras tú cocinas.',
  },
  {
    key: 'link.1000',
    track: 'link',
    metric: 'linkOrders',
    threshold: 1000,
    title: 'Mil sin teclear',
    description: 'Mil pedidos que nadie tuvo que pasar a mano.',
  },

  // Constancia (semanas seguidas con al menos un pedido)
  {
    key: 'streak.2',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 2,
    title: 'Dos de dos',
    description: 'Dos semanas seguidas con pedidos. Ya hay costumbre.',
  },
  {
    key: 'streak.4',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 4,
    title: 'Un mes sin fallar',
    description: '4 semanas seguidas recibiendo pedidos. Tus clientes ya cuentan contigo.',
  },
  {
    key: 'streak.8',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 8,
    title: 'Dos meses firmes',
    description: '8 semanas seguidas con pedidos. La constancia ya se nota.',
  },
  {
    key: 'streak.12',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 12,
    title: 'Temporada completa',
    description: '12 semanas seguidas. Un trimestre entero sin bajar la cortina.',
  },
  {
    key: 'streak.26',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 26,
    title: 'Medio año al pie del cañón',
    description: '26 semanas seguidas con pedidos. Eso es disciplina.',
  },
  {
    key: 'streak.52',
    track: 'streak',
    metric: 'weeklyStreak',
    threshold: 52,
    title: 'Un año sin parar',
    description: '52 semanas seguidas. Un año completo con la cocina prendida.',
  },

  // Clientes distintos
  {
    key: 'customers.10',
    track: 'customers',
    metric: 'uniqueCustomers',
    threshold: 10,
    title: 'La voz se corre',
    description: '10 personas distintas ya te pidieron. Alguien le contó a alguien.',
  },
  {
    key: 'customers.50',
    track: 'customers',
    metric: 'uniqueCustomers',
    threshold: 50,
    title: 'Agenda llena',
    description: '50 clientes distintos, cada uno con su número para volver a escribirle.',
  },
  {
    key: 'customers.100',
    track: 'customers',
    metric: 'uniqueCustomers',
    threshold: 100,
    title: 'Cien caras',
    description: '100 clientes distintos. Cien personas que ya saben dónde pedirte.',
  },
  {
    key: 'customers.250',
    track: 'customers',
    metric: 'uniqueCustomers',
    threshold: 250,
    title: 'Medio barrio',
    description: '250 clientes distintos ya probaron tu comida.',
  },
  {
    key: 'customers.500',
    track: 'customers',
    metric: 'uniqueCustomers',
    threshold: 500,
    title: 'Fama local',
    description: '500 clientes distintos. Tu cocina ya tiene nombre en la zona.',
  },

  // El cliente más fiel
  {
    key: 'fan.5',
    track: 'fan',
    metric: 'topCustomerOrders',
    threshold: 5,
    title: 'Ya es de confianza',
    description: 'Un cliente ya te pidió 5 veces. Seguro ya sabes qué va a pedir.',
  },
  {
    key: 'fan.10',
    track: 'fan',
    metric: 'topCustomerOrders',
    threshold: 10,
    title: 'Cliente de cabecera',
    description: 'Un mismo cliente llegó a 10 pedidos contigo. Eso se cuida.',
  },
  {
    key: 'fan.25',
    track: 'fan',
    metric: 'topCustomerOrders',
    threshold: 25,
    title: 'Fan número uno',
    description: 'Alguien te ha pedido 25 veces. Ya es parte de la casa.',
  },

  // Visitas al menú
  {
    key: 'menu.100',
    track: 'menu',
    metric: 'menuVisits',
    threshold: 100,
    title: 'Vitrina abierta',
    description: 'Tu menú ya recibió 100 visitas. La gente se asoma a ver qué hay hoy.',
  },
  {
    key: 'menu.1000',
    track: 'menu',
    metric: 'menuVisits',
    threshold: 1000,
    title: 'Mil antojos',
    description: '1,000 visitas a tu menú. Tu link ya circula.',
  },
  {
    key: 'menu.5000',
    track: 'menu',
    metric: 'menuVisits',
    threshold: 5000,
    title: 'Se comparte solo',
    description: '5,000 visitas. Tu menú pasa de chat en chat.',
  },

  // Momentos clave (primeras veces)
  {
    key: 'moments.delivery',
    track: 'moments',
    metric: 'deliveries',
    threshold: 1,
    title: 'Hasta la puerta',
    description: 'Tu primer pedido a domicilio llegó a su destino con tu propio repartidor.',
  },
  {
    key: 'moments.stamp',
    track: 'moments',
    metric: 'loyaltyStamps',
    threshold: 1,
    title: 'Primer sello',
    description: 'Le diste su primer sello a un cliente. Ahora tiene una razón más para volver.',
  },
  {
    key: 'moments.reward',
    track: 'moments',
    metric: 'loyaltyRedemptions',
    threshold: 1,
    title: 'Tarjeta llena',
    description:
      'Un cliente completó su tarjeta y canjeó su premio. Tu programa de lealtad funciona.',
  },
  {
    key: 'moments.table',
    track: 'moments',
    metric: 'tableOrders',
    threshold: 1,
    title: 'Mesa servida',
    description: 'Llegó tu primer pedido desde el QR de una mesa.',
  },
  {
    key: 'moments.year',
    track: 'moments',
    metric: 'yearsOnPedilo',
    threshold: 1,
    title: 'Un año juntos',
    description: 'Cumpliste un año recibiendo pedidos con Pedilo.',
  },
];

const byKey = new Map(ACHIEVEMENTS.map((achievement) => [achievement.key, achievement]));

export function findAchievement(key: string): AchievementDefinition | undefined {
  return byKey.get(key);
}

/** Metas de cada métrica, ordenadas de menor a mayor (lo que el repositorio debe fechar). */
export function thresholdsByMetric(): Record<AchievementMetric, number[]> {
  const result = Object.fromEntries(
    ACHIEVEMENT_METRICS.map((metric) => [metric, [] as number[]]),
  ) as Record<AchievementMetric, number[]>;
  for (const achievement of ACHIEVEMENTS) result[achievement.metric].push(achievement.threshold);
  for (const metric of ACHIEVEMENT_METRICS) result[metric].sort((a, b) => a - b);
  return result;
}
