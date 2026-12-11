import { vi } from 'vitest';
import {
  BUMP_VERSION_AND_DELETE_SCRIPT,
  SET_IF_VERSIONS_SCRIPT,
  type AuthCacheRedis,
} from './AuthUserCache.js';

/** In-memory Redis that runs AuthUserCache's two Lua scripts with the same semantics. */
export function fakeAuthRedis() {
  const values = new Map<string, string>();
  const client: AuthCacheRedis & { values: Map<string, string> } = {
    values,
    mGet: vi.fn(async (keys: string[]) => keys.map((key) => values.get(key) ?? null)),
    eval: vi.fn(
      async (
        script: string,
        { keys, arguments: args }: { keys: string[]; arguments: string[] },
      ) => {
        if (script === SET_IF_VERSIONS_SCRIPT) {
          for (let i = 1; i < keys.length; i += 1) {
            if ((values.get(keys[i]!) ?? '0') !== args[i + 1]) return 0;
          }
          values.set(keys[0]!, args[0]!);
          return 1;
        }
        if (script === BUMP_VERSION_AND_DELETE_SCRIPT) {
          const next = Number(values.get(keys[0]!) ?? '0') + 1;
          values.set(keys[0]!, String(next));
          keys.slice(1).forEach((key) => values.delete(key));
          return next;
        }
        throw new Error('unexpected script');
      },
    ),
  };
  return client;
}
