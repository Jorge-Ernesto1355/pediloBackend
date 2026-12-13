import { describe, expect, it } from 'vitest';
import { makeSignature } from 'better-auth/crypto';
import { readSignedSessionToken } from './signedSessionCookie.js';

/** Signs a session cookie value with better-auth's own HMAC, as better-call does. */
async function signCookieValue(token: string, secret: string): Promise<string> {
  return encodeURIComponent(`${token}.${await makeSignature(token, secret)}`);
}

const config = {
  name: '__Secure-better-auth.session_token',
  secret: 'cookie-secret-0123456789abcdef',
};

describe('readSignedSessionToken', () => {
  it('accepts a cookie signed exactly as better-auth signs it', async () => {
    const value = await signCookieValue('session-token-1', config.secret);

    expect(readSignedSessionToken(`theme=dark; ${config.name}=${value}`, config)).toBe(
      'session-token-1',
    );
  });

  it('rejects forged, unsigned or differently named cookies', async () => {
    const forged = await signCookieValue('session-token-1', 'attacker-secret-0123456789');
    const valid = await signCookieValue('session-token-1', config.secret);

    expect(readSignedSessionToken(`${config.name}=${forged}`, config)).toBeNull();
    expect(readSignedSessionToken(`${config.name}=session-token-1`, config)).toBeNull();
    expect(readSignedSessionToken(`better-auth.session_token=${valid}`, config)).toBeNull();
    expect(readSignedSessionToken(null, config)).toBeNull();
  });

  it('uses the first cookie with the name, like better-auth', async () => {
    const first = await signCookieValue('first-token', config.secret);
    const second = await signCookieValue('second-token', config.secret);

    expect(
      readSignedSessionToken(`${config.name}=${first}; ${config.name}=${second}`, config),
    ).toBe('first-token');
  });
});
