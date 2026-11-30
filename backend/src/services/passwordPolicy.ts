import crypto from 'crypto';
import type { Role } from '../types';

/**
 * Password policy (F-16):
 *  - customers / suppliers: 10+ characters, staff (admin): 12+ characters, max 128 (bcrypt uses 72 bytes)
 *  - not a well-known password, not just the email name
 *  - not found in the Have I Been Pwned breach corpus (k-anonymity: only the first
 *    5 hex chars of the SHA-1 leave the server; fails open if the service is unreachable)
 */

const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'passw0rd', 'p@ssw0rd', 'p@ssword',
  '12345678', '123456789', '1234567890', '0123456789', '11111111', '00000000', '12341234', '87654321',
  'qwertyuiop', 'qwerty123', 'qwerty1234', '1q2w3e4r', '1q2w3e4r5t', 'asdfghjkl', 'iloveyou1', 'abc12345',
  'abcd1234', 'admin123', 'admin1234', 'adminpass', 'adminpass123', 'adminpass123!', 'welcome1', 'welcome123',
  'letmein1', 'sunshine1', 'football1', 'srilanka', 'srilanka123', 'colombo123', 'carparts', 'carparts123',
  'changeme', 'changeme123', 'secret123', 'superman1', 'trustno1',
]);

export function minLengthFor(role: Role): number {
  return role === 'admin' ? 12 : 10;
}

async function isPwned(password: string): Promise<boolean> {
  if (process.env.PWNED_PASSWORD_CHECK === 'false') return false;
  const sha1 = crypto.createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'carparts-finder-password-check' },
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split('\n').some((line) => {
      const [hash, count] = line.trim().split(':');
      return hash === suffix && Number(count) > 0;
    });
  } catch {
    return false; // fail open: never block sign-up because the check service is down
  }
}

/** Returns an error message, or null when the password is acceptable. */
export async function passwordProblem(password: string, role: Role, email?: string): Promise<string | null> {
  const min = minLengthFor(role);
  if (password.length < min) return `Password must be at least ${min} characters`;
  if (password.length > 128) return 'Password must be at most 128 characters';
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'This password is too common. Please choose another one.';
  if (/^(.)\1+$/.test(password)) return 'Please choose a less predictable password.';
  const local = email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && lower.includes(local)) return 'Your password must not contain your email name.';
  if (await isPwned(password)) {
    return 'This password has appeared in a known data breach. Please choose a different password.';
  }
  return null;
}
