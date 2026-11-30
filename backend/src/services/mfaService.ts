import crypto from 'crypto';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';

/**
 * Admin two-step verification (F-14): RFC 6238 TOTP (Google Authenticator, Microsoft Authenticator, Authy...).
 * Secrets are encrypted at rest with AES-256-GCM.
 */

authenticator.options = { window: 1, step: 30 };

function key(): Buffer {
  const raw = process.env.MFA_ENCRYPTION_KEY || `${process.env.JWT_SECRET}::mfa`;
  return crypto.createHash('sha256').update(raw).digest();
}

export function encryptSecret(secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decryptSecret(stored: string): string {
  const [iv, tag, enc] = stored.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

export async function newMfaSecret(email: string) {
  const secret = authenticator.generateSecret(20);
  const otpauth = authenticator.keyuri(email, 'CarParts Finder', secret);
  const qr = await QRCode.toDataURL(otpauth);
  return { secret, otpauth, qr };
}

/**
 * Checks a 6-digit code. Returns the absolute time-step that matched (used to refuse re-use of the
 * same code), or null when invalid.
 */
export function checkOtp(code: string, secret: string): number | null {
  const clean = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const delta = authenticator.checkDelta(clean, secret);
  if (delta === null) return null;
  return Math.floor(Date.now() / 1000 / 30) + delta;
}
