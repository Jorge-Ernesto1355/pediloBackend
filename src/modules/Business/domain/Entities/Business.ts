export interface BusinessProps {
  id: string;
  name: string;
  slug: string;
  /** Veces que cambió su URL. Sin dato (negocio recién armado en memoria) cuenta como 0. */
  slugChangeCount?: number;
  qrCodeToken: string;
  description?: string | null;
  logoUrl?: string | null;
  logoBlurUrl?: string | null;
  coverUrl?: string | null;
  coverBlurUrl?: string | null;
  ubication?: string | null;
  ubicationMaps?: BusinessCoordinates | null;
  businessSchedule?: BusinessSchedule;
  createdAt: Date;
  updatedAt: Date;
}

export interface BusinessScheduleDay {
  key: string;
  label: string;
  enabled: boolean;
}

export interface BusinessSchedule {
  days: BusinessScheduleDay[];
  openTime: string;
  closeTime: string;
}

export interface BusinessCoordinates {
  latitude: number;
  longitude: number;
}

import { MAX_SLUG_CHANGES } from '../businessSlug.js';

export class Business {
  private constructor(private readonly props: BusinessProps) {}

  public static create(props: BusinessProps): Business {
    return new Business(props);
  }

  public get id(): string {
    return this.props.id;
  }

  public get name(): string {
    return this.props.name;
  }

  public get slug(): string {
    return this.props.slug;
  }

  /** Cambios de URL que le quedan (para avisarle en el formulario antes de guardar). */
  public get slugChangesLeft(): number {
    return Math.max(0, MAX_SLUG_CHANGES - (this.props.slugChangeCount ?? 0));
  }

  public get qrCodeToken(): string {
    return this.props.qrCodeToken;
  }

  public get description(): string | null | undefined {
    return this.props.description;
  }

  public get logoUrl(): string | undefined {
    return this.props.logoUrl ?? undefined;
  }

  public get coverUrl(): string | undefined {
    return this.props.coverUrl ?? undefined;
  }

  public get logoBlurUrl(): string | undefined {
    return this.props.logoBlurUrl ?? undefined;
  }

  public get coverBlurUrl(): string | undefined {
    return this.props.coverBlurUrl ?? undefined;
  }

  public get ubication(): string | null | undefined {
    return this.props.ubication;
  }

  public get ubicationMaps(): BusinessCoordinates | null | undefined {
    return this.props.ubicationMaps;
  }

  public get businessSchedule(): BusinessSchedule | undefined {
    return this.props.businessSchedule;
  }

  public toJSON(): BusinessProps & { slugChangesLeft: number } {
    return { ...this.props, slugChangesLeft: this.slugChangesLeft };
  }
}
