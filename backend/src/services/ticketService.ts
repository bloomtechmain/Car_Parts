import pool from '../config/db';
import { ticketHiddenFromSupplierSql } from './accountService';
import { sendTicketToSuppliers, sendTicketConfirmation } from './emailService';

interface CreateTicketInput {
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin?: string;
  part_name: string;
  part_description?: string;
  part_category: string;
  full_name: string;
  email: string;
  phone: string;
  location: string;
  customer_user_id: number;
  /** true = saved but not sent to suppliers until the customer verifies their email */
  held?: boolean;
}

export async function createTicket(data: CreateTicketInput) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const ticketNumberResult = await client.query<{ generate_ticket_number: string }>(
      'SELECT generate_ticket_number()'
    );
    const ticketNumber = ticketNumberResult.rows[0].generate_ticket_number;

    const ticketResult = await client.query<{ id: number }>(
      `INSERT INTO tickets (ticket_number, car_make, car_model, car_year, car_vin, part_name, part_description, part_category, customer_user_id, held)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       RETURNING id`,
      [
        ticketNumber,
        data.car_make,
        data.car_model,
        data.car_year,
        data.car_vin || null,
        data.part_name,
        data.part_description || null,
        data.part_category,
        data.customer_user_id,
        data.held === true,
      ]
    );
    const ticketId = ticketResult.rows[0].id;

    await client.query(
      `INSERT INTO customers (ticket_id, full_name, email, phone, location)
       VALUES ($1,$2,$3,$4,$5)`,
      [ticketId, data.full_name, data.email, data.phone, data.location]
    );

    await client.query('COMMIT');

    return { ticketId, ticketNumber };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Active suppliers who may receive this ticket (excludes the requester's own supplier account). */
export async function getActiveSuppliers(ticketId: number) {
  const result = await pool.query<{ email: string; company_name: string | null }>(
    `SELECT s.email, s.company_name
     FROM users s
     JOIN tickets t ON t.id = $1
     WHERE s.role = 'supplier' AND s.is_active = true
       AND NOT ${ticketHiddenFromSupplierSql('s', 't')}`,
    [ticketId]
  );
  return result.rows;
}

/** Sends a ticket to the eligible suppliers and the confirmation to the customer. */
export async function distributeTicket(ticketId: number): Promise<void> {
  const r = await pool.query(
    `SELECT t.*, c.email AS customer_email, c.full_name AS customer_name
     FROM tickets t JOIN customers c ON c.ticket_id = t.id WHERE t.id = $1`,
    [ticketId]
  );
  const ticket = r.rows[0];
  if (!ticket) return;
  const suppliers = await getActiveSuppliers(ticketId);
  await Promise.allSettled([
    sendTicketToSuppliers(ticket, suppliers),
    sendTicketConfirmation(ticket, ticket.customer_email, ticket.customer_name),
  ]);
}

/** After email verification: un-hold the customer's requests and send them to suppliers. */
export async function releaseHeldTickets(userId: number): Promise<number> {
  const r = await pool.query(
    `UPDATE tickets SET held = false WHERE customer_user_id = $1 AND held = true RETURNING id`,
    [userId]
  );
  for (const row of r.rows) {
    distributeTicket(row.id).catch((err) => console.error('Distribute ticket error:', err.message));
  }
  return r.rows.length;
}
