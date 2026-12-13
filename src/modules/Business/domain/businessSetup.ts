/**
 * Configuración inicial del negocio ("primeros pasos"): qué le falta para empezar a vender.
 *
 * WhatsApp y menú se deducen de los datos reales (si ya están, el paso está hecho y no se vuelve
 * a pedir). Revisar el menú público y compartir el enlace son opcionales: se guardan como hechos
 * u omitidos en `Business.setupProgress`.
 */
export const SETUP_STEPS = ['whatsapp', 'menu', 'review', 'share'] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number];

export const OPTIONAL_SETUP_STEPS = ['review', 'share'] as const;
export type OptionalSetupStepId = (typeof OPTIONAL_SETUP_STEPS)[number];

export type SetupStepStatus = 'done' | 'skipped' | 'pending';
export type SetupProgress = Partial<Record<OptionalSetupStepId, 'done' | 'skipped'>>;

export interface BusinessSetupFacts {
  hasWhatsapp: boolean;
  productCount: number;
  progress: SetupProgress;
}

export interface BusinessSetup {
  steps: { id: SetupStepId; status: SetupStepStatus; optional: boolean }[];
  /** El primer paso pendiente; `null` si ya no falta nada. */
  nextStep: SetupStepId | null;
  /** Ya no se muestra la guía: lo esencial está hecho y lo opcional, hecho u omitido. */
  completed: boolean;
  productCount: number;
}

export function isOptionalSetupStep(step: string): step is OptionalSetupStepId {
  return (OPTIONAL_SETUP_STEPS as readonly string[]).includes(step);
}

/** Lee lo guardado en la base sin confiar en su forma (es JSON libre). */
export function parseSetupProgress(value: unknown): SetupProgress {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const progress: SetupProgress = {};
  for (const step of OPTIONAL_SETUP_STEPS) {
    const status = (value as Record<string, unknown>)[step];
    if (status === 'done' || status === 'skipped') progress[step] = status;
  }
  return progress;
}

export function computeBusinessSetup(facts: BusinessSetupFacts): BusinessSetup {
  const status: Record<SetupStepId, SetupStepStatus> = {
    whatsapp: facts.hasWhatsapp ? 'done' : 'pending',
    menu: facts.productCount > 0 ? 'done' : 'pending',
    review: facts.progress.review ?? 'pending',
    share: facts.progress.share ?? 'pending',
  };
  const steps = SETUP_STEPS.map((id) => ({
    id,
    status: status[id],
    optional: isOptionalSetupStep(id),
  }));
  const nextStep = steps.find((step) => step.status === 'pending')?.id ?? null;
  return { steps, nextStep, completed: nextStep === null, productCount: facts.productCount };
}
