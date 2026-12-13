import { describe, expect, it } from 'vitest';
import { CacheCrypto } from './CacheCrypto.js';

const secret = 'test-secret-with-enough-entropy-0123456789';

describe('CacheCrypto', () => {
  it('round-trips a value sealed for the same key', () => {
    const crypto = new CacheCrypto(secret, 'auth');
    const sealed = crypto.seal('{"email":"owner@pedilo.mx"}', 'key-1');

    expect(sealed).not.toContain('owner@pedilo.mx');
    expect(crypto.open(sealed, 'key-1')).toBe('{"email":"owner@pedilo.mx"}');
  });

  it('rejects a value moved to another key, tampered with, or sealed by another context', () => {
    const crypto = new CacheCrypto(secret, 'auth');
    const sealed = crypto.seal('payload', 'key-1');
    const [version, iv, tag, body] = sealed.split('.');
    const flipped = `${body!.startsWith('A') ? 'B' : 'A'}${body!.slice(1)}`;

    expect(crypto.open(sealed, 'key-2')).toBeNull();
    expect(crypto.open([version, iv, tag, flipped].join('.'), 'key-1')).toBeNull();
    expect(new CacheCrypto(secret, 'create-menu').open(sealed, 'key-1')).toBeNull();
    expect(new CacheCrypto(`${secret}-rotated`, 'auth').open(sealed, 'key-1')).toBeNull();
    expect(crypto.open('not-sealed', 'key-1')).toBeNull();
  });

  it('derives stable digests that hide the raw identifier', () => {
    const crypto = new CacheCrypto(secret, 'auth');

    expect(crypto.digest('user', 'user-1')).toBe(crypto.digest('user', 'user-1'));
    expect(crypto.digest('user', 'user-1')).not.toContain('user-1');
    expect(crypto.digest('session', 'user-1')).not.toBe(crypto.digest('user', 'user-1'));
    expect(new CacheCrypto(secret, 'other').digest('user', 'user-1')).not.toBe(
      crypto.digest('user', 'user-1'),
    );
  });
});
