import { TourId, TourProgressRepository } from '../ports/TourProgressRepository.js';

/**
 * Avance de los recorridos guiados. La versión solo sube: un dispositivo con una versión vieja
 * del panel no puede hacer que un recorrido más nuevo vuelva a aparecer.
 */
export class TourProgressService {
  constructor(private readonly tours: TourProgressRepository) {}

  get(userId: string) {
    return this.tours.get(userId);
  }

  complete(userId: string, tour: TourId, version: number) {
    return this.tours.raise(userId, tour, version);
  }
}
