import { User } from '../../domain/entities/User';
import { AuthSessionReader } from '../../domain/ports/AuthProvider';
import { UserRepository } from '../../domain/ports/userRepository';

export class GetCurrentUser {
  constructor(
    private readonly authProvider: AuthSessionReader,
    private readonly userRepository: UserRepository,
  ) {}

  async execute(headers: Headers): Promise<User | null> {
    const sessionUser = await this.authProvider.getSession(headers);
    if (!sessionUser) return null;

    return this.userRepository.findById(sessionUser.getId());
  }

  /** For requests already authenticated by `requireAuth`: skips a second session lookup. */
  executeForUserId(userId: string): Promise<User | null> {
    return this.userRepository.findById(userId);
  }
}
