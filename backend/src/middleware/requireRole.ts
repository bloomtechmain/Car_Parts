import { Response, NextFunction } from 'express';
import { AuthRequest } from '../types';

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  };
}

/**
 * Admin sessions must have passed TOTP two-step verification (F-14).
 * An admin without MFA set up can only reach the MFA setup endpoints.
 */
export function requireMfa(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.user?.role === 'admin' && !req.session?.mfa) {
    res.status(403).json({
      error: 'Two-step verification is required for admin accounts.',
      code: req.user.mfa_enabled ? 'MFA_REQUIRED' : 'MFA_SETUP_REQUIRED',
    });
    return;
  }
  next();
}

/** Only the main system admin may view or manage system users (customers, suppliers, applications). */
export function requireMainAdmin(req: AuthRequest, res: Response, next: NextFunction): void {
  if (req.user?.role !== 'admin' || !req.user.is_main_admin) {
    res.status(403).json({ error: 'Only the main system admin can manage users.' });
    return;
  }
  next();
}
