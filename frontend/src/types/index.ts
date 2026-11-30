export type Role = 'admin' | 'supplier' | 'customer';

export interface User {
  id: number;
  email: string;
  role: Role;
  company_name: string | null;
  /** Main system admin — the only admin who can view/manage users */
  is_main_admin?: boolean;
  mfa_enabled?: boolean;
  /** This session passed admin two-step verification */
  mfa_passed?: boolean;
  email_verified?: boolean;
}

export interface Ticket {
  id: number;
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin?: string | null;
  part_name: string;
  part_description?: string | null;
  part_category: string;
  status: 'open' | 'replied' | 'closed';
  created_at: string;
  reply_count?: number;
  i_replied?: boolean;
}

export interface AdminTicket extends Ticket {
  customer_name: string;
  customer_email: string;
}

export interface Customer {
  full_name: string;
  email: string;
  phone: string;
  location: string;
}

export interface SupplierReply {
  id: number;
  ticket_id: number;
  supplier_id: number;
  price: number | null;
  delivery_days: number | null;
  admin_price: number | null;
  notes: string | null;
  image_url: string | null;
  created_at: string;
  company_name?: string;
  supplier_email?: string;
}

export interface TicketDetail extends Ticket {
  customer?: Customer;
  replies: SupplierReply[];
  my_reply?: SupplierReply | null;
  selected_reply_id?: number | null;
}

export interface FindPartsFormData {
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
}

export interface SupplierAccount {
  id: number;
  email: string;
  company_name: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

/* ── Customer portal ── */
export interface CustomerTicket {
  id: number;
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  part_name: string;
  part_category: string;
  status: 'open' | 'replied' | 'closed';
  created_at: string;
  selected_reply_id: number | null;
  quotes_received: number;
  options_ready: number;
  /** Saved, but waiting for email verification before going to suppliers */
  held?: boolean;
  order_id?: number | null;
  order_status?: OrderStatus | null;
}

export interface CustomerOption {
  reply_id: number;
  option_number: number;
  admin_price: number;
  delivery_days: number;
}

export interface CustomerTicketDetail {
  id: number;
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin: string | null;
  part_name: string;
  part_description: string | null;
  part_category: string;
  status: 'open' | 'replied' | 'closed';
  created_at: string;
  selected_reply_id: number | null;
  quotes_received: number;
  full_name: string;
  phone: string;
  location: string;
  options: CustomerOption[];
  order: TicketOrderSummary | null;
}

export interface CustomerAccount {
  id: number;
  email: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  ticket_count: number;
  active_count: number;
  order_count: number;
  last_request_at: string | null;
}

/* ── Orders: checkout + shipment tracking ── */
export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'preparing'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export interface ShippingDetails {
  ship_name: string;
  ship_phone: string;
  ship_address1: string;
  ship_address2?: string | null;
  ship_city: string;
  ship_district: string;
  ship_postal_code: string;
  ship_notes?: string | null;
}

export interface OrderEvent {
  id: number;
  /** An order status, or 'payment_failed' / 'refunded' */
  status: string;
  note: string | null;
  actor_role: 'customer' | 'supplier' | 'admin' | 'system';
  created_at: string;
}

/** Fields depend on who is looking: customers never get supplier fields, suppliers never get the
 *  platform price or payment details (and get the address only once the order is paid). */
export interface Order extends Partial<ShippingDetails> {
  id: number;
  order_number: string;
  ticket_id: number;
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin?: string | null;
  part_name: string;
  part_category: string;
  option_number: number;
  /** The chosen option (customer/admin views) */
  reply_id?: number | null;
  delivery_days: number | null;
  status: OrderStatus;
  status_label: string;
  payment_status: 'unpaid' | 'paid' | 'refunded';
  courier_name: string | null;
  tracking_number: string | null;
  paid_at: string | null;
  created_at: string;
  updated_at: string;
  amount?: string | number;
  supplier_price?: string | number | null;
  payment_ref?: string | null;
  card_brand?: string | null;
  card_last4?: string | null;
  supplier_name?: string | null;
  supplier_email?: string | null;
  customer_name?: string | null;
  customer_email?: string | null;
  events?: OrderEvent[];
}

export interface TicketOrderSummary {
  id: number;
  order_number: string;
  status: OrderStatus;
  payment_status: 'unpaid' | 'paid' | 'refunded';
  reply_id: number | null;
}
