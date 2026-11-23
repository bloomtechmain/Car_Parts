import { Request } from 'express';
import pool from '../config/db';
import { AuthRequest } from '../types';

/**
 * Append-only audit trail (F-14 / K-02): who did what, to what, from where.
 * Never throws — an audit failure must not break the action itself, but it is logged.
 */
export async function audit(
  req: Request | AuthRequest,
  action: string,
  target?: unknown,
  meta?: Record<string, unknown>,
  actorId?: number | null
): Promise<void> {
  try {
    const actor = actorId ?? (req as AuthRequest).user?.id ?? null;
    await pool.query(
      `INSERT INTO audit_log (actor_id, action, target, ip, user_agent, meta)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        actor,
        action,
        target === undefined || target === null ? null : String(target),
        req.ip || null,
        String(req.headers['user-agent'] || '').slice(0, 300),
        meta ? JSON.stringify(meta) : null,
      ]
    );
  } catch (err) {
    console.error('[audit] failed to write audit log:', (err as Error).message);
  }
}
