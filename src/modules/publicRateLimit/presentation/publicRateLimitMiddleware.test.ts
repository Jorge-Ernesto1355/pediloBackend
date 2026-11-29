import { describe, expect, it } from 'vitest';
import { ipFingerprint, publicActionFor } from './publicRateLimitMiddleware.js';

describe('Middleware del limitador público', () => {
  it('clasifica cada endpoint público de mesa; uno nuevo usa el límite más estricto', () => {
    expect(publicActionFor('GET', '/')).toBe('read');
    expect(publicActionFor('GET', '/orders')).toBe('read');
    expect(publicActionFor('GET', '/move-options')).toBe('move');
    expect(publicActionFor('POST', '/diner-session')).toBe('session');
    expect(publicActionFor('POST', '/orders')).toBe('order');
    expect(publicActionFor('POST', '/orders/abc/cancel')).toBe('cancel');
    expect(publicActionFor('POST', '/move-requests/abc/cancel')).toBe('cancel');
    expect(publicActionFor('POST', '/calls')).toBe('call');
    expect(publicActionFor('POST', '/move')).toBe('move');
    expect(publicActionFor('POST', '/algo-nuevo')).toBe('order');
  });

  it('la IP se guarda como huella HMAC: estable, distinta por secreto y sin la IP en claro', () => {
    const a = ipFingerprint('203.0.113.7', 'secreto-1');
    expect(a).toBe(ipFingerprint('203.0.113.7', 'secreto-1'));
    expect(a).not.toBe(ipFingerprint('203.0.113.8', 'secreto-1'));
    expect(a).not.toBe(ipFingerprint('203.0.113.7', 'secreto-2'));
    expect(a).not.toContain('203');
    expect(a).toHaveLength(32);
  });
});
