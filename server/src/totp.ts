// TOTP (RFC 6238, sur HOTP RFC 4226) : SHA-1, 6 chiffres, pas de 30 s, comme Google Authenticator, Aegis, 1Password ou
// Bitwarden. Secrets de 20 octets en base32 (RFC 4648, sans remplissage).
import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_S = 30;
export const DIGITS = 6;

export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32 invalide');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newSecret = (): string => base32(randomBytes(20));

export function hotp(secret: string, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, '0');
}

export const stepAt = (ms: number): number => Math.floor(ms / 1000 / STEP_S);

/**
 * Pas de temps (t-1, t ou t+1 : 30 s de décalage d'horloge admis) dont le code est `code`, s'il est plus récent que
 * `after` ; null sinon. Un code déjà utilisé (pas <= after) est refusé : il ne se rejoue pas.
 */
export function verifyTotp(secret: string, code: string, ms: number, after: number | null = null): number | null {
  const c = String(code).replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const now = stepAt(ms);
  for (const s of [now - 1, now, now + 1]) {
    if (after != null && s <= after) continue;
    if (timingSafeEqual(Buffer.from(hotp(secret, s)), Buffer.from(c))) return s;
  }
  return null;
}

export function otpauthUri(secret: string, account: string, issuer = 'STT Cockpit'): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_S}`;
}

/** Codes de secours : sans caractère ambigu (0/o, 1/l/i), deux groupes de cinq, environ 49 bits chacun. */
const RC = 'abcdefghjkmnpqrstuvwxyz23456789';
export function recoveryCodes(n = 10): string[] {
  const one = () => Array.from({ length: 10 }, () => RC[randomInt(RC.length)]).join('');
  return Array.from({ length: n }, () => {
    const s = one();
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
export const normRecovery = (s: string): string => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
