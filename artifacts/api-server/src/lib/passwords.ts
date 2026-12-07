import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
export const DUMMY_PASSWORD_HASH = 'scrypt$' + '00'.repeat(16) + '$' + '00'.repeat(64);

export function validateCredentials(body: unknown, registering = false) {
  if (!body || typeof body !== 'object') throw new Error('Enter a valid email and password.');
  const values = body as Record<string, unknown>;
  const email = typeof values.email === 'string' ? values.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid email address.');
  }
  if (typeof values.password !== 'string' || values.password.length < 10 || values.password.length > 128) {
    throw new Error('Use a password between 10 and 128 characters.');
  }
  const firstName = typeof values.firstName === 'string' ? values.firstName.trim() : '';
  if (registering && (!firstName || firstName.length > 80 || /[\x00-\x1f\x7f]/.test(firstName))) {
    throw new Error('Enter your name using 1 to 80 characters.');
  }
  return { email, password: values.password, firstName };
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64) as Buffer;
  return `scrypt$${salt}$${key.toString('hex')}`;
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const match = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/.exec(encoded);
  if (!match) return false;
  const key = await deriveKey(password, match[1], 64) as Buffer;
  return timingSafeEqual(key, Buffer.from(match[2], 'hex'));
}
