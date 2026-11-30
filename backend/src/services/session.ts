import { Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Role, SessionClaims } from '../types';

/**
 * Sessions (F-06 / F-07):
 *  - the JWT lives in an httpOnly, SameSite=Strict cookie, so page JavaScript (and any XSS) can't read it
 *  - it carries the user's token_version; authenticate() compares it with the DB on every request,
 *    so deactivation, password change and logout revoke sessions immediately
 *  - algorithm pinned to HS256
 */

export const SESSION_COOKIE = 'cpf_session';

const HOURS: Record<Role, number> = {
  admin: Number(process.env.SESSION_HOURS_ADMIN || 8),
  supplier: Number(process.env.SESSION_HOURS_SUPPLIER || 24),
  customer: Number(process.env.SESSION_HOURS_CUSTOMER || 24 * 7),
};

export function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) {
    throw new Error('JWT_SECRET must be set to a random string of at least 32 characters (64+ recommended)');
  }
  return s;
}

export function issueSession(res: Response, claims: SessionClaims): void {
  const hours = HOURS[claims.role] || 8;
  const token = jwt.sign(claims, jwtSecret(), { algorithm: 'HS256', expiresIn: `${hours}h` });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: hours * 60 * 60 * 1000,
  });
}

export function clearSession(res: Response): void {
  res.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  });
}

export function verifySession(token: string): SessionClaims {
  return jwt.verify(token, jwtSecret(), { algorithms: ['HS256'] }) as SessionClaims;
}
