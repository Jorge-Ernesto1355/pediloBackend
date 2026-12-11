import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

const FORMAT_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_SALT = 'pedilo-redis-cache';

/**
 * Protects data stored in Redis even if the Redis instance or its traffic is exposed:
 * - Keys never contain raw identifiers (session tokens, user ids): they are HMAC-SHA256 digests.
 * - Values are encrypted and authenticated with AES-256-GCM. The Redis key is the additional
 *   authenticated data, so a value copied to another key fails to decrypt.
 * Both keys are derived with HKDF from the server secret and a per-cache context, so one cache
 * cannot read or forge another cache's entries.
 */
export class CacheCrypto {
  private readonly indexKey: Buffer;
  private readonly sealKey: Buffer;

  constructor(secret: string, context: string) {
    if (!secret) throw new Error('CacheCrypto requires a secret');
    this.indexKey = Buffer.from(hkdfSync('sha256', secret, HKDF_SALT, `${context}:index:v1`, 32));
    this.sealKey = Buffer.from(hkdfSync('sha256', secret, HKDF_SALT, `${context}:seal:v1`, 32));
  }

  /** Deterministic, non-reversible identifier for use inside a Redis key. */
  digest(kind: string, value: string): string {
    return createHmac('sha256', this.indexKey)
      .update(`${kind}\0${value}`, 'utf8')
      .digest('base64url');
  }

  seal(plaintext: string, aad: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.sealKey, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return [
      FORMAT_VERSION,
      iv.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  }

  /** Returns null for anything that was not sealed by this instance for this exact key. */
  open(sealed: string, aad: string): string | null {
    const parts = sealed.split('.');
    if (parts.length !== 4 || parts[0] !== FORMAT_VERSION) return null;
    try {
      const iv = Buffer.from(parts[1]!, 'base64url');
      const tag = Buffer.from(parts[2]!, 'base64url');
      if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;
      const decipher = createDecipheriv('aes-256-gcm', this.sealKey, iv, {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(Buffer.from(parts[3]!, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      return null;
    }
  }
}
