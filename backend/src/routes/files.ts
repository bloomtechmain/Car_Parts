import { Router, Response } from 'express';
import fs from 'fs';
import pool from '../config/db';
import { authenticate } from '../middleware/auth';
import { requireRole, requireMfa } from '../middleware/requireRole';
import { AuthRequest } from '../types';
import { SAFE_FILE_NAME, replyFilePath } from '../services/r2Service';

/**
 * Supplier reply images (F-17 / D-09): only the admin and the supplier who uploaded the image
 * can open it. Customers never see supplier images (anonymity), anonymous users get 401.
 */
async function serveReplyImage(req: AuthRequest, res: Response): Promise<void> {
  const name = String(req.params.name);
  if (!SAFE_FILE_NAME.test(name)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }

  if (req.user!.role === 'supplier') {
    const own = await pool.query(
      `SELECT 1 FROM supplier_replies WHERE supplier_id = $1 AND image_url LIKE '%/' || $2`,
      [req.user!.id, name]
    );
    if (!own.rows[0]) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
  }

  const file = replyFilePath(name);
  if (!fs.existsSync(file)) {
    res.status(404).json({ error: 'Not found' });
    return;
  }

  const ext = name.split('.').pop()!.toLowerCase();
  res.setHeader('Content-Type', ext === 'webp' ? 'image/webp' : ext === 'png' ? 'image/png' : 'image/jpeg');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('Content-Disposition', 'inline');
  res.setHeader('Cache-Control', 'private, max-age=300');
  fs.createReadStream(file).pipe(res);
}

const router = Router();
const guard = [authenticate, requireRole('admin', 'supplier'), requireMfa];

router.get('/api/files/replies/:name', ...guard, serveReplyImage);
// Images uploaded before this change were stored with /uploads/... URLs — same protection
router.get('/uploads/replies/:name', ...guard, serveReplyImage);

export default router;
