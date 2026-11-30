import { PoolClient } from 'pg';
import pool from '../config/db';
import { sendOrderStatusEmail } from './emailService';
import { maskEmail, maskPhone } from './escape';

/**
 * Order lifecycle (one order per ticket):
 *
 *   pending_payment → paid → preparing → packed → shipped → out_for_delivery → delivered → completed
 *                         ↘ cancelled (admin, any time before completion)
 *
 * - The customer creates the order at checkout (option + shipping details) and pays (sandbox gateway).
 *   Payment closes the ticket.
 * - The supplier moves it forward one step at a time (paid … delivered); the admin may too.
 * - The customer confirms receipt (completed). Every change is written to order_events.
 */
export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'preparing',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivered',
  'completed',
  'cancelled',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const STATUS_LABEL: Record<OrderStatus, string> = {
  pending_payment: 'Awaiting payment',
  paid: 'Payment received',
  preparing: 'Preparing',
  packed: 'Packed',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  completed: 'Received by customer',
  cancelled: 'Cancelled',
};

/** The single next step the supplier (or admin) may move an order to */
export const NEXT_SHIPMENT_STEP: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: 'preparing',
  preparing: 'packed',
  packed: 'shipped',
  shipped: 'out_for_delivery',
  out_for_delivery: 'delivered',
};

/** Customer can confirm receipt once the part is on its way */
export const RECEIVABLE: OrderStatus[] = ['shipped', 'out_for_delivery', 'delivered'];

export type ActorRole = 'customer' | 'supplier' | 'admin' | 'system';

export async function addOrderEvent(
  db: PoolClient | typeof pool,
  orderId: number,
  status: string,
  actor: { role: ActorRole; id?: number | null },
  note?: string | null
): Promise<void> {
  await db.query(
    `INSERT INTO order_events (order_id, status, note, actor_role, actor_id) VALUES ($1,$2,$3,$4,$5)`,
    [orderId, status, note || null, actor.role, actor.id ?? null]
  );
}

export async function getOrderEvents(orderId: number) {
  const r = await pool.query(
    `SELECT id, status, note, actor_role, created_at FROM order_events WHERE order_id = $1 ORDER BY created_at ASC, id ASC`,
    [orderId]
  );
  return r.rows;
}

/** Every order column + ticket/supplier/customer context. Filter with a WHERE clause. */
export const ORDER_SELECT = `
  SELECT o.*, t.ticket_number, t.car_make, t.car_model, t.car_year, t.car_vin, t.part_name, t.part_category,
         u.company_name AS supplier_name, u.email AS supplier_email,
         c.full_name AS customer_name, c.email AS customer_email
  FROM orders o
  JOIN tickets t ON t.id = o.ticket_id
  LEFT JOIN users u ON u.id = o.supplier_id
  LEFT JOIN customers c ON c.ticket_id = o.ticket_id`;

const SHIPPING_FIELDS = [
  'ship_name', 'ship_phone', 'ship_address1', 'ship_address2', 'ship_city',
  'ship_district', 'ship_postal_code', 'ship_notes',
] as const;

type Row = Record<string, unknown>;

function pick(row: Row, keys: readonly string[]): Row {
  const out: Row = {};
  for (const k of keys) out[k] = row[k];
  return out;
}

const COMMON = [
  'id', 'order_number', 'ticket_id', 'ticket_number', 'car_make', 'car_model', 'car_year', 'part_name',
  'part_category', 'option_number', 'delivery_days', 'status', 'payment_status', 'courier_name',
  'tracking_number', 'paid_at', 'created_at', 'updated_at',
];

/** Customer view: their price, shipping and payment receipt — never the supplier's identity or price. */
export function customerView(row: Row): Row {
  return {
    ...pick(row, [...COMMON, 'car_vin', 'reply_id', 'amount', 'payment_ref', 'card_brand', 'card_last4', ...SHIPPING_FIELDS]),
    status_label: STATUS_LABEL[row.status as OrderStatus],
  };
}

/**
 * Supplier view: their own quote price and, once the order is paid, the delivery address needed to
 * ship it. Never the customer's email, the platform price or payment details.
 */
export function supplierView(row: Row): Row {
  const paid = row.payment_status === 'paid';
  return {
    ...pick(row, [...COMMON, 'car_vin', 'supplier_price']),
    ...(paid ? pick(row, SHIPPING_FIELDS) : {}),
    status_label: STATUS_LABEL[row.status as OrderStatus],
  };
}

/** Admin view: everything. Non-main admins see contact details masked (same rule as tickets). */
export function adminView(row: Row, isMainAdmin: boolean): Row {
  const view: Row = { ...row, status_label: STATUS_LABEL[row.status as OrderStatus] };
  if (!isMainAdmin) {
    view.ship_phone = row.ship_phone ? maskPhone(row.ship_phone) : row.ship_phone;
    view.customer_email = row.customer_email ? maskEmail(row.customer_email) : row.customer_email;
    view.supplier_email = row.supplier_email ? maskEmail(row.supplier_email) : row.supplier_email;
  }
  return view;
}

export type StatusChangeResult = { ok: true; order: Row } | { ok: false; status: number; error: string };

/**
 * Move an order to `to`, checking the transition is allowed for the actor.
 * Supplier/admin: the next shipment step only (shipped needs courier + tracking number).
 * Admin: may also cancel. Customer: confirm receipt (completed).
 */
export async function changeOrderStatus(
  orderId: number,
  to: OrderStatus,
  actor: { role: Exclude<ActorRole, 'system'>; id: number },
  extra: { courier_name?: string; tracking_number?: string; note?: string } = {}
): Promise<StatusChangeResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const cur = await client.query('SELECT * FROM orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = cur.rows[0];
    if (!order) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, error: 'Order not found' };
    }
    const from = order.status as OrderStatus;

    let allowed = false;
    if (actor.role === 'customer') {
      allowed = to === 'completed' && RECEIVABLE.includes(from);
    } else if (to === 'cancelled') {
      allowed = actor.role === 'admin' && !['completed', 'cancelled'].includes(from);
    } else {
      allowed = NEXT_SHIPMENT_STEP[from] === to;
    }
    if (!allowed) {
      await client.query('ROLLBACK');
      return {
        ok: false,
        status: 409,
        error: `This order is "${STATUS_LABEL[from]}" and can't be moved to "${STATUS_LABEL[to]}".`,
      };
    }

    const courier = extra.courier_name?.trim() || order.courier_name;
    const tracking = extra.tracking_number?.trim() || order.tracking_number;
    if (to === 'shipped' && (!courier || !tracking)) {
      await client.query('ROLLBACK');
      return { ok: false, status: 400, error: 'Enter the courier name and tracking number to mark the order as shipped.' };
    }

    // A cancelled paid order is refunded (sandbox)
    const paymentStatus = to === 'cancelled' && order.payment_status === 'paid' ? 'refunded' : order.payment_status;
    const upd = await client.query(
      `UPDATE orders SET status = $2, courier_name = $3, tracking_number = $4, payment_status = $5, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [orderId, to, courier || null, tracking || null, paymentStatus]
    );
    let note = extra.note?.trim() || null;
    if (to === 'shipped') note = [`${courier} · Tracking ${tracking}`, note].filter(Boolean).join(' — ');
    await addOrderEvent(client, orderId, to, actor, note);
    if (paymentStatus === 'refunded' && order.payment_status === 'paid') {
      await addOrderEvent(client, orderId, 'refunded', { role: 'system' }, 'Payment refunded (sandbox)');
    }
    await client.query('COMMIT');

    notifyCustomer(orderId, to).catch((err) => console.error('[order] status email error:', err?.message || err));
    return { ok: true, order: upd.rows[0] };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Email the customer about shipment milestones (runs in the background). */
export async function notifyCustomer(orderId: number, status: OrderStatus): Promise<void> {
  if (!['shipped', 'out_for_delivery', 'delivered', 'cancelled'].includes(status)) return;
  const r = await pool.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
  const o = r.rows[0];
  if (!o?.customer_email) return;
  await sendOrderStatusEmail(o.customer_email, o.customer_name || 'there', {
    order_number: o.order_number,
    ticket_number: o.ticket_number,
    part_name: o.part_name,
    vehicle: `${o.car_year} ${o.car_make} ${o.car_model}`,
    status_label: STATUS_LABEL[status],
    status,
    courier_name: o.courier_name,
    tracking_number: o.tracking_number,
  });
}
