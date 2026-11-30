import { Request, Response } from 'express';
import { z } from 'zod';
import crypto from 'crypto';
import { createTicket, distributeTicket } from '../services/ticketService';
import { sendContactFormEmail } from '../services/emailService';
import { contactInfoError } from '../services/piiGuard';
import { audit } from '../services/auditService';
import { finalizeSelection, getOfferedOptions } from '../services/selectionService';
import pool from '../config/db';
import { AuthRequest } from '../types';

const ticketSchema = z.object({
  car_make: z.string().min(1).max(100),
  car_model: z.string().min(1).max(100),
  car_year: z.number().int().min(1900).max(new Date().getFullYear() + 1),
  // VIN or (for Japanese imports) chassis number such as KDH200-0012345
  car_vin: z.string().trim().max(30).regex(/^[A-Za-z0-9 -]*$/, 'VIN / chassis number may only contain letters, numbers and dashes').optional(),
  part_name: z.string().min(1).max(255),
  part_description: z.string().max(2000).optional(),
  part_category: z.string().min(1).max(100),
  // Contact details are NOT asked for: emails go to the account email, SMS to the account phone.
  // (Older clients may still send these — they are ignored except an optional name/location.)
  full_name: z.string().max(255).optional(),
  location: z.string().max(255).optional(),
});

const MAX_REQUESTS_PER_DAY = Number(process.env.MAX_REQUESTS_PER_DAY || 10);

/** Selection tokens are stored as SHA-256 hashes (F-08) */
const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
const TOKEN_VALID = `options_token = $1 AND (options_token_expires_at IS NULL OR options_token_expires_at > NOW())`;

/** POST /api/tickets — requires a logged-in customer account. */
export async function submitTicket(req: AuthRequest, res: Response): Promise<void> {
  const parsed = ticketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    return;
  }

  // F-05: no contact details in anything that is shown to suppliers
  const piiError = contactInfoError({
    'Part name': parsed.data.part_name,
    'Part description': parsed.data.part_description,
    'Car make': parsed.data.car_make,
    'Car model': parsed.data.car_model,
    'Part category': parsed.data.part_category,
    VIN: parsed.data.car_vin,
  });
  if (piiError) {
    await audit(req, 'ticket.blocked_contact_info');
    res.status(400).json({ error: piiError });
    return;
  }

  try {
    // H-06: per-account daily limit (every request emails all suppliers)
    const recent = await pool.query(
      `SELECT COUNT(*)::int AS n FROM tickets WHERE customer_user_id = $1 AND created_at > NOW() - INTERVAL '24 hours'`,
      [req.user!.id]
    );
    if (recent.rows[0].n >= MAX_REQUESTS_PER_DAY) {
      res.status(429).json({ error: `You can send up to ${MAX_REQUESTS_PER_DAY} requests per day. Please try again tomorrow.` });
      return;
    }

    const account = await pool.query(
      `SELECT id, email, phone, email_verified FROM users WHERE id = $1 AND role = 'customer' AND is_active = true`,
      [req.user!.id]
    );
    if (!account.rows[0]) {
      res.status(403).json({ error: 'Please log in with a customer account to request a part.' });
      return;
    }
    const email: string = account.rows[0].email;
    const phone: string = account.rows[0].phone || '';
    // No name is collected — greet by the email's local part (e.g. "Hello nimal")
    const fullName = parsed.data.full_name?.trim() || email.split('@')[0];
    // F-11: requests from unverified accounts are saved but held back from suppliers
    const held = account.rows[0].email_verified === false;

    const { ticketId, ticketNumber } = await createTicket({
      ...parsed.data,
      full_name: fullName,
      email,
      phone,
      location: parsed.data.location?.trim() || '',
      customer_user_id: req.user!.id,
      held,
    });

    if (!held) await distributeTicket(ticketId);
    await audit(req, 'ticket.create', ticketId, { held });

    res.status(201).json({
      ticket_number: ticketNumber,
      ticket_id: ticketId,
      held,
      message: held
        ? 'Your request is saved. Please verify your email — we will send it to suppliers as soon as you do.'
        : 'Your part request has been submitted. Check your email for confirmation.',
    });
  } catch (err) {
    console.error('Ticket submission error:', err);
    res.status(500).json({ error: 'Failed to submit request' });
  }
}

const contactSchema = z.object({
  name: z.string().min(1).max(255),
  email: z.string().email(),
  subject: z.string().min(1).max(255),
  message: z.string().min(1).max(5000),
});

export async function submitContactForm(req: Request, res: Response): Promise<void> {
  const parsed = contactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    return;
  }

  try {
    await sendContactFormEmail(parsed.data);
    res.json({ message: 'Message sent successfully' });
  } catch (err) {
    console.error('Contact form error:', err);
    res.status(500).json({ error: 'Failed to send message' });
  }
}

/** "nimal@gmail.com" → "ni***@gmail.com" */
function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}***@${domain}`;
}

/**
 * Which customer account owns a ticket — sent to the email-link page so it can send the customer
 * to the right portal. Only a masked email hint is exposed (the caller already holds the ticket's link).
 */
async function ticketOwner(ticketId: number) {
  const r = await pool.query(
    `SELECT t.id, u.email
     FROM tickets t
     LEFT JOIN users u ON u.id = t.customer_user_id AND u.role = 'customer'
     WHERE t.id = $1`,
    [ticketId]
  );
  const row = r.rows[0];
  return {
    ticket_id: ticketId,
    has_account: Boolean(row?.email),
    account_hint: row?.email ? maskEmail(row.email) : null,
  };
}

/** GET /api/tickets/select-option?token=&reply= — preview from the email link (no login needed). */
export async function getSelectionPreview(req: Request, res: Response): Promise<void> {
  const { token, reply } = req.query;

  if (typeof token !== 'string' || typeof reply !== 'string' || !/^[0-9a-f]{64}$/.test(token) || !/^\d{1,10}$/.test(reply)) {
    res.status(400).json({ error: 'Missing token or reply parameter' });
    return;
  }

  const ticketResult = await pool.query(
    `SELECT t.id, t.ticket_number, t.car_make, t.car_model, t.car_year,
            t.part_name, t.part_category, t.status
     FROM tickets t
     WHERE t.${TOKEN_VALID}`,
    [hashToken(token)]
  );

  if (!ticketResult.rows[0]) {
    res.status(404).json({ error: 'Invalid or expired selection link' });
    return;
  }

  const ticket = ticketResult.rows[0];

  if (ticket.status === 'closed') {
    res.status(410).json({
      error: 'This ticket has already been completed',
      already_selected: true,
      owner: await ticketOwner(ticket.id),
    });
    return;
  }

  const options = await getOfferedOptions(ticket.id);
  const index = options.findIndex((o) => String(o.id) === String(reply));
  if (index === -1) {
    res.status(404).json({ error: 'Option not found' });
    return;
  }

  res.json({
    ticket_number: ticket.ticket_number,
    car_make: ticket.car_make,
    car_model: ticket.car_model,
    car_year: ticket.car_year,
    part_name: ticket.part_name,
    part_category: ticket.part_category,
    option: {
      reply_id: options[index].id,
      admin_price: options[index].admin_price,
      delivery_days: options[index].delivery_days,
      option_number: index + 1,
    },
    // Account tickets continue to checkout (shipping + payment) in the customer portal
    owner: await ticketOwner(ticket.id),
  });
}

/** POST /api/tickets/confirm-selection — confirm from the email link (no login needed). */
export async function confirmSelection(req: Request, res: Response): Promise<void> {
  const schema = z.object({
    token: z.string().regex(/^[0-9a-f]{64}$/),
    reply_id: z.number().int().positive(),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' });
    return;
  }

  const ticketResult = await pool.query(
    `SELECT id, status, customer_user_id FROM tickets WHERE ${TOKEN_VALID}`,
    [hashToken(parsed.data.token)]
  );
  if (!ticketResult.rows[0]) {
    res.status(404).json({ error: 'Invalid or expired selection link' });
    return;
  }

  const ticketId: number = ticketResult.rows[0].id;
  // Tickets owned by a customer account must go through checkout (shipping details + payment)
  if (ticketResult.rows[0].customer_user_id) {
    res.status(409).json({
      error: 'Please log in to your customer portal to add shipping details and pay for this option.',
      checkout_required: true,
      owner: await ticketOwner(ticketId),
    });
    return;
  }
  const result = await finalizeSelection(ticketId, parsed.data.reply_id);
  await audit(req, 'selection.confirm_via_link', ticketId, { ok: result.ok, reply_id: parsed.data.reply_id });
  if (!result.ok) {
    res.status(result.status).json({
      error: result.error,
      already_selected: result.already_selected,
      ...(result.already_selected ? { owner: await ticketOwner(ticketId) } : {}),
    });
    return;
  }
  res.json({
    message: 'Order confirmed successfully',
    option_number: result.option_number,
    owner: await ticketOwner(ticketId),
  });
}
