import { Response } from 'express';
import { z } from 'zod';
import pool from '../config/db';
import { AuthRequest } from '../types';
import { uploadFile } from '../services/r2Service';
import { ticketHiddenFromSupplierSql } from '../services/accountService';
import { contactInfoError } from '../services/piiGuard';
import { audit } from '../services/auditService';

// A supplier never sees tickets raised by their own customer account (same email/phone),
// nor requests held back until the customer verifies their email
const HIDDEN = `(t.held OR ${ticketHiddenFromSupplierSql('me', 't')})`;

export async function getTickets(req: AuthRequest, res: Response): Promise<void> {
  const result = await pool.query(
    `SELECT t.id, t.ticket_number, t.car_make, t.car_model, t.car_year, t.car_vin,
            t.part_name, t.part_description, t.part_category, t.status, t.created_at,
            COUNT(sr.id)::int AS reply_count,
            EXISTS(SELECT 1 FROM supplier_replies WHERE ticket_id = t.id AND supplier_id = $1) AS i_replied
     FROM tickets t
     JOIN users me ON me.id = $1
     LEFT JOIN supplier_replies sr ON sr.ticket_id = t.id
     WHERE t.status != 'closed' AND NOT ${HIDDEN}
     GROUP BY t.id
     ORDER BY t.created_at DESC`,
    [req.user!.id]
  );
  res.json({ tickets: result.rows, total: result.rows.length });
}

export async function getTicket(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  const ticketResult = await pool.query(
    `SELECT t.id, t.ticket_number, t.car_make, t.car_model, t.car_year, t.car_vin,
            t.part_name, t.part_description, t.part_category, t.status, t.created_at
     FROM tickets t
     JOIN users me ON me.id = $2
     WHERE t.id = $1 AND t.status != 'closed' AND NOT ${HIDDEN}`,
    [id, req.user!.id]
  );

  if (!ticketResult.rows[0]) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  const myReplyResult = await pool.query(
    `SELECT id, price, delivery_days, notes, image_url, created_at FROM supplier_replies
     WHERE ticket_id = $1 AND supplier_id = $2`,
    [id, req.user!.id]
  );

  res.json({
    ...ticketResult.rows[0],
    my_reply: myReplyResult.rows[0] || null,
  });
}

const replySchema = z.object({
  price: z.preprocess(
    (v) => (v !== '' && v !== null && v !== undefined ? Number(v) : undefined),
    z.number().positive().max(100_000_000).optional()
  ),
  delivery_days: z.preprocess(
    (v) => (v !== '' && v !== null && v !== undefined ? Number(v) : undefined),
    z.number().int().positive({ message: 'Delivery days must be a positive number' }).max(365)
  ),
  notes: z.string().max(2000).optional(),
});

export async function submitReply(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const parsed = replySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid input' });
    return;
  }

  // F-05: suppliers must not pass their contact details (notes are admin-only, but keep them clean)
  const piiError = contactInfoError({ Notes: parsed.data.notes });
  if (piiError) {
    await audit(req, 'reply.blocked_contact_info', id);
    res.status(400).json({ error: piiError });
    return;
  }

  const ticketResult = await pool.query(
    `SELECT t.id, t.status FROM tickets t
     JOIN users me ON me.id = $2
     WHERE t.id = $1 AND t.status <> 'closed' AND NOT ${HIDDEN}`,
    [id, req.user!.id]
  );
  if (!ticketResult.rows[0]) {
    res.status(404).json({ error: 'Ticket not found' });
    return;
  }

  const existing = await pool.query(
    'SELECT id FROM supplier_replies WHERE ticket_id = $1 AND supplier_id = $2',
    [id, req.user!.id]
  );
  if (existing.rows[0]) {
    res.status(409).json({ error: 'You have already replied to this ticket' });
    return;
  }

  let imageUrl: string | null = null;
  if (req.file) {
    // Throws a 400 for anything that is not a real image (checked by its bytes, then re-encoded)
    imageUrl = await uploadFile(req.file.buffer);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const replyResult = await client.query(
      `INSERT INTO supplier_replies (ticket_id, supplier_id, price, delivery_days, notes, image_url)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, ticket_id, price, delivery_days, notes, image_url, created_at`,
      [id, req.user!.id, parsed.data.price || null, parsed.data.delivery_days, parsed.data.notes || null, imageUrl]
    );

    if (ticketResult.rows[0].status === 'open') {
      await client.query(`UPDATE tickets SET status = 'replied' WHERE id = $1`, [id]);
    }

    await client.query('COMMIT');
    await audit(req, 'reply.create', id, { reply_id: replyResult.rows[0].id });
    res.status(201).json(replyResult.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      res.status(409).json({ error: 'You have already replied to this ticket' });
      return;
    }
    console.error('Reply error:', (err as Error).message);
    res.status(500).json({ error: 'Failed to submit reply' });
  } finally {
    client.release();
  }
}

export async function getMyReplies(req: AuthRequest, res: Response): Promise<void> {
  const result = await pool.query(
    `SELECT sr.id, sr.ticket_id, sr.price, sr.delivery_days, sr.notes, sr.image_url, sr.created_at,
            t.ticket_number, t.car_make, t.car_model, t.part_name, t.status AS ticket_status
     FROM supplier_replies sr
     JOIN tickets t ON t.id = sr.ticket_id
     WHERE sr.supplier_id = $1
     ORDER BY sr.created_at DESC`,
    [req.user!.id]
  );
  res.json({ replies: result.rows });
}
