import type { User } from '@/modules/auth/domain/entities/User.js';
import type { UserRepository } from '@/modules/auth/domain/ports/userRepository.js';
import { authUserCache, type AuthUserCache } from './AuthUserCache.js';

/** Read-through cache for the user returned by /me and resolved by `requireAuth`. */
export class CachedUserRepository implements UserRepository {
  constructor(
    private readonly source: UserRepository,
    private readonly cache: AuthUserCache = authUserCache,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.cache.getUser(id, () => this.source.findById(id));
  }

  findByEmail(email: string): Promise<User | null> {
    return this.source.findByEmail(email);
  }
}
