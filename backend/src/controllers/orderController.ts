import { Response } from 'express';
import { z } from 'zod';
import pool from '../config/db';
import { AuthRequest } from '../types';
import { audit } from '../services/auditService';
import { getOfferedOptions, finalizeSelection } from '../services/selectionService';
import { chargeCard } from '../services/mockPaymentGateway';
import {
  ORDER_SELECT,
  ORDER_STATUSES,
  OrderStatus,
  addOrderEvent,
  getOrderEvents,
  changeOrderStatus,
  customerView,
  supplierView,
  adminView,
} from '../services/orderService';

export const SRI_LANKA_DISTRICTS = [
  'Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota',
  'Jaffna', 'Kalutara', 'Kandy', 'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale',
  'Matara', 'Monaragala', 'Mullaitivu', 'Nuwara Eliya', 'Polonnaruwa', 'Puttalam', 'Ratnapura',
  'Trincomalee', 'Vavuniya',
] as const;

const optionalText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : null));

const shippingSchema = z.object({
  ship_name: z.string().trim().min(2, 'Enter the recipient’s full name').max(120),
  ship_phone: z.string().trim().regex(/^\+?[0-9 ()-]{9,20}$/, 'Enter a valid phone number'),
  ship_address1: z.string().trim().min(3, 'Enter the street address').max(200),
  ship_address2: optionalText(200),
  ship_city: z.string().trim().min(2, 'Enter the city / town').max(80),
  ship_district: z.enum(SRI_LANKA_DISTRICTS, { message: 'Choose a district' }),
  ship_postal_code: z.string().trim().regex(/^\d{5}$/, 'Postal code must be 5 digits'),
  ship_notes: optionalText(500),
});

function firstError(err: z.ZodError): string {
  return err.issues[0]?.message || 'Invalid input';
}

const orderNumberFor = (ticketNumber: string) => `ORD-${ticketNumber.replace(/^CPF-/, '')}`;

/* ─────────────────────────────── Customer ─────────────────────────────── */

/**
 * POST /api/customer/tickets/:id/checkout — choose an option + give shipping details.
 * Creates (or, before payment, updates) the ticket's order in "Awaiting payment".
 */
export async function checkout(req: AuthRequest, res: Response): Promise<void> {
  const parsed = z.object({ reply_id: z.number().int().positive(), shipping: shippingSchema }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }
  const { reply_id, shipping } = parsed.data;

  const t = await pool.query(
    `SELECT id, ticket_number, status, options_token IS NOT NULL AS options_sent
     FROM tickets WHERE id = $1 AND customer_user_id = $2`,
    [req.params.id, req.user!.id]
  );
  const ticket = t.rows[0];
  if (!ticket) {
    res.status(404).json({ error: 'Request not found' });
    return;
  }
  if (ticket.status === 'closed') {
    res.status(410).json({ error: 'This request has already been completed.', already_selected: true });
    return;
  }
  if (!ticket.options_sent) {
    res.status(400).json({ error: 'Options for this request are not ready yet.' });
    return;
  }

  const options = await getOfferedOptions(ticket.id);
  const index = options.findIndex((o) => o.id === reply_id);
  if (index === -1) {
    res.status(404).json({ error: 'Option not found for this request' });
    return;
  }
  const chosen = options[index];
  const reply = await pool.query('SELECT supplier_id, price FROM supplier_replies WHERE id = $1', [reply_id]);

  const values = [
    reply_id, reply.rows[0].supplier_id, index + 1, chosen.admin_price, reply.rows[0].price, chosen.delivery_days,
    shipping.ship_name, shipping.ship_phone, shipping.ship_address1, shipping.ship_address2, shipping.ship_city,
    shipping.ship_district, shipping.ship_postal_code, shipping.ship_notes,
  ];

  const existing = await pool.query('SELECT id, status FROM orders WHERE ticket_id = $1', [ticket.id]);
  let orderId: number;
  if (existing.rows[0]) {
    if (existing.rows[0].status !== 'pending_payment') {
      res.status(410).json({ error: 'This order has already been paid.', already_selected: true });
      return;
    }
    orderId = existing.rows[0].id;
    await pool.query(
      `UPDATE orders SET reply_id=$2, supplier_id=$3, option_number=$4, amount=$5, supplier_price=$6, delivery_days=$7,
              ship_name=$8, ship_phone=$9, ship_address1=$10, ship_address2=$11, ship_city=$12, ship_district=$13,
              ship_postal_code=$14, ship_notes=$15, updated_at=NOW()
       WHERE id = $1 AND status = 'pending_payment'`,
      [orderId, ...values]
    );
    await addOrderEvent(pool, orderId, 'pending_payment', { role: 'customer', id: req.user!.id },
      `Checkout updated — Option ${index + 1}`);
  } else {
    const ins = await pool.query(
      `INSERT INTO orders (order_number, ticket_id, customer_user_id, reply_id, supplier_id, option_number, amount,
              supplier_price, delivery_days, ship_name, ship_phone, ship_address1, ship_address2, ship_city,
              ship_district, ship_postal_code, ship_notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       ON CONFLICT (ticket_id) DO NOTHING
       RETURNING id`,
      [orderNumberFor(ticket.ticket_number), ticket.id, req.user!.id, ...values]
    );
    if (!ins.rows[0]) {
      res.status(409).json({ error: 'Checkout is already in progress for this request. Please refresh.' });
      return;
    }
    orderId = ins.rows[0].id;
    await addOrderEvent(pool, orderId, 'pending_payment', { role: 'customer', id: req.user!.id },
      `Option ${index + 1} selected — awaiting payment`);
  }

  await audit(req, 'order.checkout', orderId, { ticket_id: ticket.id, reply_id });
  const r = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
  res.json(customerView(r.rows[0]));
}

const cardSchema = z.object({
  cardholder_name: z.string().trim().min(2, 'Enter the name on the card').max(100),
  card_number: z.string().trim().regex(/^[0-9 -]{12,23}$/, 'Enter a valid card number'),
  exp_month: z.number().int().min(1, 'Invalid expiry month').max(12, 'Invalid expiry month'),
  exp_year: z.number().int().min(0).max(2100),
  cvc: z.string().trim().regex(/^\d{3,4}$/, 'Enter a valid CVC'),
});

/**
 * POST /api/customer/orders/:id/pay — pay through the SANDBOX gateway.
 * On success the selection is finalised (ticket closed, notifications sent) and the order becomes "paid".
 */
export async function payOrder(req: AuthRequest, res: Response): Promise<void> {
  const parsed = cardSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }

  const r = await pool.query(
    `SELECT id, ticket_id, reply_id, amount, status, order_number FROM orders WHERE id = $1 AND customer_user_id = $2`,
    [req.params.id, req.user!.id]
  );
  const order = r.rows[0];
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.status !== 'pending_payment') {
    res.status(409).json({ error: 'This order has already been paid.' });
    return;
  }

  const charge = chargeCard(parsed.data, Number(order.amount));
  if (!charge.ok) {
    await addOrderEvent(pool, order.id, 'payment_failed', { role: 'customer', id: req.user!.id },
      `${charge.error}${charge.last4 ? ` (${charge.brand} •••• ${charge.last4})` : ''}`);
    await audit(req, 'order.payment_failed', order.id);
    res.status(402).json({ error: charge.error });
    return;
  }

  // Closes the ticket — only one payment can win if two race
  const sel = await finalizeSelection(order.ticket_id, order.reply_id, {
    order_number: order.order_number,
    payment_ref: charge.reference,
  });
  if (!sel.ok) {
    res.status(sel.status).json({ error: sel.error });
    return;
  }

  await pool.query(
    `UPDATE orders SET status = 'paid', payment_status = 'paid', payment_ref = $2, card_brand = $3, card_last4 = $4,
            paid_at = NOW(), updated_at = NOW()
     WHERE id = $1`,
    [order.id, charge.reference, charge.brand, charge.last4]
  );
  await addOrderEvent(pool, order.id, 'paid', { role: 'customer', id: req.user!.id },
    `Rs. ${Number(order.amount).toLocaleString('en-LK')} paid by ${charge.brand} •••• ${charge.last4} · Ref ${charge.reference}`);
  await audit(req, 'order.paid', order.id, { payment_ref: charge.reference });

  const full = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [order.id]);
  res.json(customerView(full.rows[0]));
}

/** GET /api/customer/orders */
export async function getMyOrders(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} WHERE o.customer_user_id = $1 ORDER BY o.created_at DESC`, [req.user!.id]);
  res.json({ orders: r.rows.map(customerView) });
}

/** GET /api/customer/orders/:id */
export async function getMyOrder(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} WHERE o.id = $1 AND o.customer_user_id = $2`, [req.params.id, req.user!.id]);
  if (!r.rows[0]) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ ...customerView(r.rows[0]), events: await getOrderEvents(r.rows[0].id) });
}

/** POST /api/customer/orders/:id/received — customer confirms the part arrived. */
export async function confirmReceived(req: AuthRequest, res: Response): Promise<void> {
  const own = await pool.query('SELECT id FROM orders WHERE id = $1 AND customer_user_id = $2', [req.params.id, req.user!.id]);
  if (!own.rows[0]) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const result = await changeOrderStatus(own.rows[0].id, 'completed', { role: 'customer', id: req.user!.id },
    { note: 'Customer confirmed the part was received' });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await audit(req, 'order.received', own.rows[0].id);
  const full = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [own.rows[0].id]);
  res.json(customerView(full.rows[0]));
}

/* ─────────────────────────────── Supplier ─────────────────────────────── */

/** Suppliers see shipment milestones, but not payment notes (platform price / card details). */
const SUPPLIER_EVENT_STATUSES = new Set(['paid', 'preparing', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'completed', 'cancelled']);

/** GET /api/supplier/orders */
export async function getSupplierOrders(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} WHERE o.supplier_id = $1 ORDER BY o.created_at DESC`, [req.user!.id]);
  res.json({ orders: r.rows.map(supplierView) });
}

/** GET /api/supplier/orders/:id */
export async function getSupplierOrder(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} WHERE o.id = $1 AND o.supplier_id = $2`, [req.params.id, req.user!.id]);
  if (!r.rows[0]) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  const events = (await getOrderEvents(r.rows[0].id))
    .filter((e) => SUPPLIER_EVENT_STATUSES.has(e.status))
    .map((e) => (e.status === 'paid' ? { ...e, note: null } : e));
  res.json({ ...supplierView(r.rows[0]), events });
}

const statusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  courier_name: z.string().trim().max(100).optional(),
  tracking_number: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
});

/** POST /api/supplier/orders/:id/status — move the shipment one step forward. */
export async function updateSupplierOrderStatus(req: AuthRequest, res: Response): Promise<void> {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }
  const own = await pool.query('SELECT id FROM orders WHERE id = $1 AND supplier_id = $2', [req.params.id, req.user!.id]);
  if (!own.rows[0]) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (parsed.data.status === 'cancelled' || parsed.data.status === 'completed') {
    res.status(403).json({ error: 'Suppliers can only update the shipment steps.' });
    return;
  }
  const { status, ...extra } = parsed.data;
  const result = await changeOrderStatus(own.rows[0].id, status as OrderStatus, { role: 'supplier', id: req.user!.id }, extra);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await audit(req, 'order.status', own.rows[0].id, { status });
  const full = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [own.rows[0].id]);
  res.json(supplierView(full.rows[0]));
}

/* ─────────────────────────────── Admin ─────────────────────────────── */

/** GET /api/admin/orders */
export async function getAdminOrders(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} ORDER BY o.created_at DESC`);
  res.json({ orders: r.rows.map((o) => adminView(o, req.user?.is_main_admin === true)) });
}

/** GET /api/admin/orders/:id */
export async function getAdminOrder(req: AuthRequest, res: Response): Promise<void> {
  const r = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [req.params.id]);
  if (!r.rows[0]) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ ...adminView(r.rows[0], req.user?.is_main_admin === true), events: await getOrderEvents(r.rows[0].id) });
}

/** POST /api/admin/orders/:id/status — admin can move the shipment forward or cancel the order. */
export async function updateAdminOrderStatus(req: AuthRequest, res: Response): Promise<void> {
  const parsed = statusSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }
  if (parsed.data.status === 'completed') {
    res.status(403).json({ error: 'Only the customer can confirm receipt.' });
    return;
  }
  const { status, ...extra } = parsed.data;
  const result = await changeOrderStatus(Number(req.params.id), status as OrderStatus, { role: 'admin', id: req.user!.id }, extra);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  await audit(req, 'order.status', req.params.id, { status });
  const full = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [req.params.id]);
  res.json(adminView(full.rows[0], req.user?.is_main_admin === true));
}
