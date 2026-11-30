import dotenv from 'dotenv';
import { mailer as resend, senderAddress, configProblems, EMAIL_PROVIDER } from './mailer';
import { esc, oneLine, maskEmail } from './escape';

dotenv.config();

const FROM = senderAddress();
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@carpartsfinder.com';
const DEV_OVERRIDE = process.env.DEV_EMAIL_OVERRIDE;

{
  const problems = configProblems();
  if (problems.length) {
    console.warn(`[email] WARNING: ${EMAIL_PROVIDER} email is not configured — emails will NOT be delivered:\n  - ${problems.join('\n  - ')}\n  Run "npm run test:email" to check.`);
  } else {
    console.log(`[email] Using ${EMAIL_PROVIDER.toUpperCase()} — sending as ${FROM}`);
  }
}

function resolveRecipient(intended: string): { to: string[]; devNote: string } {
  if (DEV_OVERRIDE && intended !== DEV_OVERRIDE) {
    return { to: [DEV_OVERRIDE], devNote: `[DEV → intended for: ${oneLine(intended)}] ` };
  }
  return { to: [intended], devNote: '' };
}

interface TicketData {
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin?: string | null;
  part_name: string;
  part_category: string;
  part_description?: string | null;
}

interface SupplierEmail {
  email: string;
  company_name: string | null;
}

function partDetailsTable(ticket: TicketData): string {
  return `
    <table style="border-collapse:collapse;width:100%;margin:16px 0;">
      <tr style="background:#f59e0b;color:#0a0f1e;">
        <th style="padding:10px 14px;text-align:left;">Field</th>
        <th style="padding:10px 14px;text-align:left;">Details</th>
      </tr>
      <tr style="background:#f9fafb;"><td style="padding:10px 14px;font-weight:600;">Ticket #</td><td style="padding:10px 14px;">${esc(ticket.ticket_number)}</td></tr>
      <tr><td style="padding:10px 14px;font-weight:600;">Car Make</td><td style="padding:10px 14px;">${esc(ticket.car_make)}</td></tr>
      <tr style="background:#f9fafb;"><td style="padding:10px 14px;font-weight:600;">Car Model</td><td style="padding:10px 14px;">${esc(ticket.car_model)}</td></tr>
      <tr><td style="padding:10px 14px;font-weight:600;">Year</td><td style="padding:10px 14px;">${esc(ticket.car_year)}</td></tr>
      ${ticket.car_vin ? `<tr style="background:#f9fafb;"><td style="padding:10px 14px;font-weight:600;">VIN</td><td style="padding:10px 14px;">${esc(ticket.car_vin)}</td></tr>` : ''}
      <tr style="background:#f9fafb;"><td style="padding:10px 14px;font-weight:600;">Part Category</td><td style="padding:10px 14px;">${esc(ticket.part_category)}</td></tr>
      <tr><td style="padding:10px 14px;font-weight:600;">Part Name</td><td style="padding:10px 14px;">${esc(ticket.part_name)}</td></tr>
      ${ticket.part_description ? `<tr style="background:#f9fafb;"><td style="padding:10px 14px;font-weight:600;">Description</td><td style="padding:10px 14px;">${esc(ticket.part_description)}</td></tr>` : ''}
    </table>
  `;
}

export async function sendTicketToSuppliers(
  ticket: TicketData,
  suppliers: SupplierEmail[]
): Promise<void> {
  if (suppliers.length === 0) {
    console.log('[email] No active suppliers — skipping supplier notification');
    return;
  }

  const emails = suppliers.map((s) => {
    const { to, devNote } = resolveRecipient(s.email);
    return {
      from: FROM,
      to,
      subject: `${devNote}New Part Request — Ticket ${ticket.ticket_number}`,
      html: `
        <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
          ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for supplier: ${esc(s.email)} (${esc(s.company_name || 'Unknown')})</div>` : ''}
          <div style="background:#f59e0b;padding:24px 32px;">
            <h1 style="margin:0;color:#0a0f1e;font-size:22px;">New Part Request</h1>
            <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">A customer is looking for a part — can you help?</p>
          </div>
          <div style="padding:32px;">
            <p style="color:#94a3b8;margin-bottom:8px;">Hello ${esc(s.company_name || 'Supplier')},</p>
            <p style="color:#e2e8f0;line-height:1.6;">A new part request <strong style="color:#f59e0b;">Ticket #${esc(ticket.ticket_number)}</strong> has been submitted for a <strong style="color:#f59e0b;">${esc(ticket.car_year)} ${esc(ticket.car_make)} ${esc(ticket.car_model)}</strong>. If you have the <strong>${esc(ticket.part_name)}</strong> available, please log in to your supplier dashboard and submit your quote with your price and estimated delivery time.</p>
            ${partDetailsTable(ticket)}
            <div style="text-align:center;margin:32px 0;">
              <a href="${FRONTEND_URL}/dashboard/supplier" style="background:#f59e0b;color:#0a0f1e;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;">View & Reply to Ticket</a>
            </div>
            <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:16px;">Customer contact information is not included. All communication is managed through the platform.</p>
          </div>
        </div>
      `,
    };
  });

  const result = await resend.batch.send(emails);
  if (result.error) {
    console.error('[email] Supplier batch send error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Supplier notifications sent to ${suppliers.length} supplier(s)`);
  }
}

export async function sendTicketConfirmation(
  ticket: TicketData,
  customerEmail: string,
  customerName: string
): Promise<void> {
  const { to, devNote } = resolveRecipient(customerEmail);

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Your Part Request — Ticket ${ticket.ticket_number}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for customer: ${esc(customerEmail)}</div>` : ''}
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">Request Received!</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">We're finding suppliers for your part</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(customerName)},</p>
          <p style="color:#e2e8f0;line-height:1.6;">Your part request has been submitted successfully. Our network of suppliers has been notified and will review your request.</p>
          <div style="background:#1a2235;border:1px solid #f59e0b;border-radius:10px;padding:20px;margin:24px 0;text-align:center;">
            <p style="color:#94a3b8;margin:0 0 6px;font-size:13px;">YOUR TICKET NUMBER</p>
            <p style="color:#f59e0b;font-size:28px;font-weight:700;margin:0;letter-spacing:2px;">${esc(ticket.ticket_number)}</p>
          </div>
          <p style="color:#94a3b8;font-size:14px;">Part: <strong style="color:#e2e8f0;">${esc(ticket.part_name)}</strong> for ${esc(ticket.car_year)} ${esc(ticket.car_make)} ${esc(ticket.car_model)}</p>
          <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:24px;">We will contact you once we have pricing options ready. Keep this ticket number for your reference.</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Customer confirmation error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Customer confirmation sent → ${maskEmail(to[0])}`);
  }
}

export interface QuoteOption {
  reply_id: number;
  admin_price: number;
  delivery_days: number;
  option_number: number;
}

export async function sendOptionsEmail(
  ticket: TicketData & { ticket_number: string; options_token: string },
  customerEmail: string,
  customerName: string,
  options: QuoteOption[]
): Promise<void> {
  const { to, devNote } = resolveRecipient(customerEmail);

  const optionCards = options.map((opt) => {
    const selectUrl = `${FRONTEND_URL}/select-option?token=${encodeURIComponent(ticket.options_token)}&reply=${encodeURIComponent(String(opt.reply_id))}`;
    return `
      <div style="background:#1a2235;border:1px solid #1e2d45;border-radius:12px;padding:20px;margin-bottom:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <span style="background:#f59e0b;color:#0a0f1e;font-weight:700;font-size:12px;padding:4px 10px;border-radius:20px;">OPTION ${opt.option_number}</span>
        </div>
        <p style="color:#f59e0b;font-size:26px;font-weight:700;margin:0 0 6px;">Rs. ${Number(opt.admin_price).toLocaleString('si-LK')}</p>
        <p style="color:#94a3b8;font-size:14px;margin:0 0 16px;">Estimated delivery: <strong style="color:#e2e8f0;">${opt.delivery_days} day${opt.delivery_days !== 1 ? 's' : ''}</strong></p>
        <a href="${selectUrl}" style="display:inline-block;background:#f59e0b;color:#0a0f1e;padding:10px 24px;border-radius:8px;text-decoration:none;font-weight:700;font-size:14px;">Select This Option</a>
      </div>
    `;
  }).join('');

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Pricing Options Ready — Ticket ${ticket.ticket_number}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for customer: ${esc(customerEmail)}</div>` : ''}
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">Your Pricing Options Are Ready!</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Please choose the option that best suits you</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(customerName)},</p>
          <p style="color:#e2e8f0;line-height:1.6;">We have found <strong>${options.length} option${options.length !== 1 ? 's' : ''}</strong> for your <strong>${esc(ticket.part_name)}</strong> request (${esc(ticket.car_year)} ${esc(ticket.car_make)} ${esc(ticket.car_model)}).</p>

          <div style="background:#1a2235;border:1px solid #f59e0b;border-radius:10px;padding:12px 20px;margin:20px 0;text-align:center;">
            <p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">TICKET NUMBER</p>
            <p style="color:#f59e0b;font-size:18px;font-weight:700;margin:0;letter-spacing:2px;">${esc(ticket.ticket_number)}</p>
          </div>

          <p style="color:#94a3b8;font-size:14px;margin-bottom:20px;">Review the options below and click <strong style="color:#f59e0b;">Select This Option</strong> on the one you prefer to place your order:</p>

          ${optionCards}

          <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:8px;">Once you select an option, your order will be confirmed and we will take care of the rest. Supplier details are not shown — all arrangements are handled by CarParts Finder.</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Options email error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Options email sent to customer → ${maskEmail(to[0])}`);
  }
}

export async function sendOrderConfirmationToCustomer(
  ticket: TicketData & { ticket_number: string },
  customerEmail: string,
  customerName: string,
  option: { admin_price: number; delivery_days: number; option_number: number },
  order?: { order_number: string; payment_ref: string | null }
): Promise<void> {
  const { to, devNote } = resolveRecipient(customerEmail);
  const trackUrl = `${FRONTEND_URL}/dashboard/customer/orders`;

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Payment Received — Order ${oneLine(order?.order_number || ticket.ticket_number)} Confirmed`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for customer: ${esc(customerEmail)}</div>` : ''}
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">Payment Received — Your Order Is Confirmed</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Your supplier is now preparing your part</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(customerName)},</p>
          <p style="color:#e2e8f0;line-height:1.6;">Thank you! We received your payment for <strong>${esc(ticket.part_name)}</strong> (${esc(ticket.car_year)} ${esc(ticket.car_make)} ${esc(ticket.car_model)}).</p>

          <div style="background:#1a2235;border:1px solid #f59e0b;border-radius:10px;padding:20px;margin:24px 0;">
            ${order ? `<p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">ORDER NUMBER</p>
            <p style="color:#f59e0b;font-size:18px;font-weight:700;margin:0 0 16px;letter-spacing:2px;">${esc(order.order_number)}</p>` : ''}
            <p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">TICKET NUMBER</p>
            <p style="color:#e2e8f0;font-weight:600;margin:0 0 12px;">${esc(ticket.ticket_number)} · Option ${option.option_number}</p>
            <p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">AMOUNT PAID</p>
            <p style="color:#f59e0b;font-size:28px;font-weight:700;margin:0 0 12px;">Rs. ${Number(option.admin_price).toLocaleString('si-LK')}</p>
            ${order?.payment_ref ? `<p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">PAYMENT REFERENCE</p>
            <p style="color:#e2e8f0;font-family:monospace;margin:0 0 12px;">${esc(order.payment_ref)}</p>` : ''}
            <p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">ESTIMATED DELIVERY</p>
            <p style="color:#e2e8f0;font-weight:600;margin:0;">Within ${option.delivery_days} day${option.delivery_days !== 1 ? 's' : ''}</p>
          </div>

          <div style="text-align:center;margin:8px 0 28px;">
            <a href="${esc(trackUrl)}" style="display:inline-block;background:#f59e0b;color:#0a0f1e;padding:14px 48px;border-radius:8px;font-weight:700;font-size:16px;text-decoration:none;letter-spacing:0.5px;">TRACK MY ORDER</a>
          </div>

          <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:8px;">We'll email you when your part ships and when it's delivered. Thank you for choosing CarParts Finder!</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Order confirmation error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Order confirmation sent to customer → ${maskEmail(to[0])}`);
  }
}

/** Shipment milestone email to the customer (shipped / out for delivery / delivered / cancelled). */
export async function sendOrderStatusEmail(
  customerEmail: string,
  customerName: string,
  o: {
    order_number: string;
    ticket_number: string;
    part_name: string;
    vehicle: string;
    status: string;
    status_label: string;
    courier_name: string | null;
    tracking_number: string | null;
  }
): Promise<void> {
  const { to, devNote } = resolveRecipient(customerEmail);
  const trackUrl = `${FRONTEND_URL}/dashboard/customer/orders`;
  const intro: Record<string, string> = {
    shipped: 'Good news — your part has been shipped.',
    out_for_delivery: 'Your part is out for delivery and should reach you soon.',
    delivered: 'Your part has been delivered. Please confirm you received it in your portal.',
    cancelled: 'Your order has been cancelled. If you paid, the payment has been refunded.',
  };

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Order ${oneLine(o.order_number)}: ${oneLine(o.status_label)}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for customer: ${esc(customerEmail)}</div>` : ''}
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">${esc(o.status_label)}</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Order ${esc(o.order_number)} · ${esc(o.part_name)}</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(customerName)},</p>
          <p style="color:#e2e8f0;line-height:1.6;">${esc(intro[o.status] || `Your order status is now: ${o.status_label}.`)}</p>
          <div style="background:#1a2235;border:1px solid #1e293b;border-radius:10px;padding:20px;margin:24px 0;">
            <p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">PART</p>
            <p style="color:#e2e8f0;font-weight:600;margin:0 0 12px;">${esc(o.part_name)} — ${esc(o.vehicle)}</p>
            ${o.courier_name && o.tracking_number ? `<p style="color:#94a3b8;margin:0 0 4px;font-size:12px;">COURIER / TRACKING</p>
            <p style="color:#f59e0b;font-weight:700;margin:0;">${esc(o.courier_name)} · ${esc(o.tracking_number)}</p>` : ''}
          </div>
          <div style="text-align:center;margin:8px 0 12px;">
            <a href="${esc(trackUrl)}" style="display:inline-block;background:#f59e0b;color:#0a0f1e;padding:12px 40px;border-radius:8px;font-weight:700;text-decoration:none;">VIEW ORDER</a>
          </div>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Order status email error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Order status (${o.status}) sent to customer → ${maskEmail(to[0])}`);
  }
}

export async function sendSupplierOrderNotification(
  supplierEmail: string,
  companyName: string | null,
  ticket: TicketData & { ticket_number: string },
  delivery_days: number
): Promise<void> {
  const { to, devNote } = resolveRecipient(supplierEmail);

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}New Paid Order — Ticket ${ticket.ticket_number}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        ${devNote ? `<div style="background:#7c3aed;padding:10px 20px;font-size:12px;color:#fff;">🔧 DEV MODE — Intended for supplier: ${esc(supplierEmail)}</div>` : ''}
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">Your Quote Was Selected &amp; Paid!</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">A customer has chosen and paid for your offer</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(companyName || 'Supplier')},</p>
          <p style="color:#e2e8f0;line-height:1.6;">A customer has selected and paid for your quote for <strong style="color:#f59e0b;">${esc(ticket.part_name)}</strong> — <strong style="color:#f59e0b;">${esc(ticket.car_year)} ${esc(ticket.car_make)} ${esc(ticket.car_model)}</strong> (Ticket <strong style="color:#f59e0b;">#${esc(ticket.ticket_number)}</strong>). Please prepare for delivery within your stated timeframe of <strong>${delivery_days} day${delivery_days !== 1 ? 's' : ''}</strong>.</p>
          ${partDetailsTable(ticket)}
          <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:16px;">Open <a href="${esc(FRONTEND_URL)}/dashboard/supplier/orders" style="color:#f59e0b;">My Orders</a> in your supplier portal to see the delivery address and update the shipment step by step (Preparing → Packed → Shipped → Out for delivery → Delivered). Please do not contact the customer outside the platform.</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Supplier order notification error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Supplier order notification sent → ${maskEmail(to[0])}`);
  }
}

export async function sendAdminSelectionNotification(params: {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  ticketNumber: string;
  ticketId: number;
  carMake: string;
  carModel: string;
  carYear: number;
  partName: string;
  partCategory: string;
  supplierName: string | null;
  option: { option_number: number; admin_price: number; delivery_days: number };
}): Promise<void> {
  const { customerName, customerEmail, customerPhone, ticketNumber, ticketId,
          carMake, carModel, carYear, partName, partCategory,
          supplierName, option } = params;

  const result = await resend.emails.send({
    from: FROM,
    to: [ADMIN_EMAIL],
    subject: `Customer Selected Option ${option.option_number} — Ticket ${ticketNumber}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">Customer Has Selected an Option</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Ticket #${esc(ticketNumber)} — Action required</p>
        </div>
        <div style="padding:32px;">
          <p style="color:#e2e8f0;line-height:1.6;margin-bottom:24px;">A customer has confirmed their option selection. Here are the full details:</p>

          <h3 style="color:#f59e0b;font-size:14px;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Customer Details</h3>
          <table style="border-collapse:collapse;width:100%;margin-bottom:24px;">
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;width:40%;">Name</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(customerName)}</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Email</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(customerEmail)}</td></tr>
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Phone</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(customerPhone)}</td></tr>
          </table>

          <h3 style="color:#f59e0b;font-size:14px;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Ticket & Vehicle</h3>
          <table style="border-collapse:collapse;width:100%;margin-bottom:24px;">
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;width:40%;">Ticket ID</td><td style="padding:10px 14px;color:#e2e8f0;">#${ticketId} (${esc(ticketNumber)})</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Car Brand</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(carMake)}</td></tr>
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Car Model</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(carModel)}</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Year</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(carYear)}</td></tr>
          </table>

          <h3 style="color:#f59e0b;font-size:14px;text-transform:uppercase;letter-spacing:1px;margin:0 0 12px;">Part & Selected Option</h3>
          <table style="border-collapse:collapse;width:100%;margin-bottom:24px;">
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;width:40%;">Part Name</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(partName)}</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Part Category</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(partCategory)}</td></tr>
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Supplier</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(supplierName || 'N/A')}</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Selected Option</td><td style="padding:10px 14px;color:#f59e0b;font-weight:700;">Option ${option.option_number}</td></tr>
            <tr style="background:#1a2235;"><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Price (Admin)</td><td style="padding:10px 14px;color:#f59e0b;font-weight:700;">Rs. ${Number(option.admin_price).toLocaleString('si-LK')}</td></tr>
            <tr><td style="padding:10px 14px;font-weight:600;color:#94a3b8;">Delivery</td><td style="padding:10px 14px;color:#e2e8f0;">${option.delivery_days} day${option.delivery_days !== 1 ? 's' : ''}</td></tr>
          </table>

          <p style="color:#64748b;font-size:13px;border-top:1px solid #1a2235;padding-top:16px;margin-top:8px;">This is an automated notification. The ticket has been marked as closed in the dashboard.</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Admin selection notification error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Admin selection notification sent → ${maskEmail(ADMIN_EMAIL)}`);
  }
}

export async function sendContactFormEmail(data: {
  name: string;
  email: string;
  subject: string;
  message: string;
}): Promise<void> {
  const result = await resend.emails.send({
    from: FROM,
    to: [ADMIN_EMAIL],
    reply_to: data.email,
    subject: `Contact Form: ${oneLine(data.subject)}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;padding:32px;">
        <h2 style="color:#f59e0b;margin-top:0;">New Contact Form Submission</h2>
        <p><strong style="color:#94a3b8;">From:</strong> ${esc(data.name)} (${esc(data.email)})</p>
        <p><strong style="color:#94a3b8;">Subject:</strong> ${esc(data.subject)}</p>
        <div style="background:#1a2235;border-radius:8px;padding:16px;margin-top:12px;">
          <p style="margin:0;color:#e2e8f0;line-height:1.7;">${esc(data.message).replace(/\n/g, '<br>')}</p>
        </div>
      </div>
    `,
  });

  if (result.error) {
    console.error('[email] Contact form error:', JSON.stringify(result.error));
  }
}

/* ───────────────────────── Supplier applications ───────────────────────── */

/** To the admin: a supplier applied for an account */
export async function sendSupplierApplicationToAdmin(app: {
  company_name: string;
  email: string;
  phone: string;
  address: string;
  business_details: string;
}): Promise<void> {
  const { to, devNote } = resolveRecipient(ADMIN_EMAIL);
  const row = (label: string, value: string, shade: boolean) =>
    `<tr${shade ? ' style="background:#1a2235;"' : ''}><td style="padding:10px 14px;font-weight:600;color:#94a3b8;width:35%;">${label}</td><td style="padding:10px 14px;color:#e2e8f0;">${esc(value) || '—'}</td></tr>`;

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}New Supplier Application — ${oneLine(app.company_name)}`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">New Supplier Application</h1>
          <p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Waiting for your approval</p>
        </div>
        <div style="padding:32px;">
          <table style="border-collapse:collapse;width:100%;margin:0 0 20px;">
            ${row('Company', app.company_name, true)}
            ${row('Email', app.email, false)}
            ${row('Phone', app.phone, true)}
            ${row('Address', app.address, false)}
            ${row('Business details', app.business_details, true)}
          </table>
          <div style="text-align:center;">
            <a href="${FRONTEND_URL}/dashboard/admin/supplier-requests" style="background:#f59e0b;color:#0a0f1e;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;">Review Application</a>
          </div>
        </div>
      </div>
    `,
  });
  if (result.error) {
    console.error('[email] Supplier application email error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Supplier application notification sent → ${maskEmail(to[0])}`);
  }
}

/** To the supplier: application approved or not approved */
export async function sendSupplierApprovalEmail(
  supplierEmail: string,
  companyName: string | null,
  approved: boolean,
  reason?: string | null
): Promise<void> {
  const { to, devNote } = resolveRecipient(supplierEmail);
  const body = approved
    ? `<p style="color:#e2e8f0;line-height:1.6;">Your account has been <strong style="color:#22c55e;">activated successfully</strong>. Our team has approved your supplier application — you can now log in to the supplier portal with the email and password you registered with, see part requests and send quotes.</p>
       <div style="text-align:center;margin:28px 0 8px;">
         <a href="${FRONTEND_URL}/dashboard/login" style="background:#f59e0b;color:#0a0f1e;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;">Log in to the Supplier Portal</a>
       </div>`
    : `<p style="color:#e2e8f0;line-height:1.6;">Thank you for applying. Unfortunately your supplier application was <strong>not approved</strong> at this time.</p>
       ${reason ? `<p style="color:#e2e8f0;line-height:1.6;"><strong>Reason:</strong> ${esc(reason)}</p>` : ''}
       <p style="color:#94a3b8;line-height:1.6;">You are welcome to apply again with updated details, or reply to this email if you have questions.</p>`;

  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}${approved ? 'Your Account Activated Successfully' : 'Your Supplier Application'} — CarParts Finder`,
    html: `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">${approved ? 'Your account activated successfully' : 'Supplier application update'}</h1>
          ${approved ? '<p style="margin:4px 0 0;color:#0a0f1e;opacity:0.8;">Welcome to the CarParts Finder supplier network</p>' : ''}
        </div>
        <div style="padding:32px;">
          <p style="color:#94a3b8;">Hello ${esc(companyName || 'Supplier')},</p>
          ${body}
        </div>
      </div>
    `,
  });
  if (result.error) {
    console.error('[email] Supplier approval email error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Supplier ${approved ? 'approval' : 'rejection'} email sent → ${maskEmail(to[0])}`);
  }
}

/* ───────────────────────── Account security emails ───────────────────────── */

function simpleEmail(title: string, bodyHtml: string): string {
  return `
      <div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto;background:#0a0f1e;color:#ffffff;border-radius:12px;overflow:hidden;">
        <div style="background:#f59e0b;padding:24px 32px;">
          <h1 style="margin:0;color:#0a0f1e;font-size:22px;">${esc(title)}</h1>
        </div>
        <div style="padding:32px;">${bodyHtml}</div>
      </div>`;
}

/** Email verification link for a new customer account (F-11) */
export async function sendVerificationEmail(email: string, token: string): Promise<void> {
  const { to, devNote } = resolveRecipient(email);
  const link = `${FRONTEND_URL}/verify-email?token=${encodeURIComponent(token)}`;
  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Verify your email — CarParts Finder`,
    html: simpleEmail('Verify your email', `
          <p style="color:#e2e8f0;line-height:1.6;">Please confirm this is your email address. Your part requests are sent to suppliers once your email is verified.</p>
          <div style="text-align:center;margin:28px 0;">
            <a href="${link}" style="background:#f59e0b;color:#0a0f1e;padding:14px 32px;border-radius:8px;text-decoration:none;font-weight:700;font-size:16px;">Verify my email</a>
          </div>
          <p style="color:#64748b;font-size:13px;">This link expires in 24 hours. If you did not create an account, you can ignore this email.</p>`),
  });
  if (result.error) {
    console.error('[email] Verification email error:', JSON.stringify(result.error));
  } else {
    console.log(`[email] Verification email sent → ${maskEmail(to[0])}`);
  }
}

/** Security alert to the account owner after repeated failed logins (F-15) */
export async function sendAccountLockedEmail(email: string, minutes: number): Promise<void> {
  const { to, devNote } = resolveRecipient(email);
  const result = await resend.emails.send({
    from: FROM,
    to,
    subject: `${devNote}Security alert: sign-in temporarily locked — CarParts Finder`,
    html: simpleEmail('Sign-in temporarily locked', `
          <p style="color:#e2e8f0;line-height:1.6;">We noticed many failed sign-in attempts on your account, so we have locked sign-in for ${Number(minutes)} minutes.</p>
          <p style="color:#e2e8f0;line-height:1.6;">If this was you, wait and try again. If it was not you, your password is still safe, but we recommend changing it to a strong, unique password after you sign in.</p>`),
  });
  if (result.error) console.error('[email] Lock alert error:', JSON.stringify(result.error));
}
