import { Response, NextFunction } from 'express';
import pool from '../config/db';
import { AuthRequest } from '../types';
import { SESSION_COOKIE, verifySession, clearSession } from '../services/session';

/**
 * Verifies the session cookie AND re-checks the account in the database on every request (F-06):
 * a deactivated/deleted user, a changed role, or a bumped token_version (logout, password change,
 * deactivation) is rejected immediately — not after the token expires.
 */
export async function authenticate(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const token: string | undefined = req.cookies?.[SESSION_COOKIE];
  if (!token) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  let claims;
  try {
    claims = verifySession(token);
  } catch {
    clearSession(res);
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  const r = await pool.query(
    `SELECT id, email, role, company_name, is_active, token_version, is_main_admin, mfa_enabled, email_verified
     FROM users WHERE id = $1`,
    [claims.id]
  );
  const u = r.rows[0];
  if (!u || !u.is_active || u.role !== claims.role || u.token_version !== claims.tv) {
    clearSession(res);
    res.status(401).json({ error: 'Your session has ended. Please log in again.' });
    return;
  }

  req.session = claims;
  req.user = {
    id: u.id,
    email: u.email,
    role: u.role,
    company_name: u.company_name,
    is_main_admin: u.role === 'admin' && u.is_main_admin === true,
    mfa_enabled: u.mfa_enabled === true,
    email_verified: u.email_verified !== false,
  };
  next();
}
