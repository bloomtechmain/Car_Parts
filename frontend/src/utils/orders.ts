import type { OrderStatus } from '../types';

export const SRI_LANKA_DISTRICTS = [
  'Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota',
  'Jaffna', 'Kalutara', 'Kandy', 'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale',
  'Matara', 'Monaragala', 'Mullaitivu', 'Nuwara Eliya', 'Polonnaruwa', 'Puttalam', 'Ratnapura',
  'Trincomalee', 'Vavuniya',
];

export const ORDER_STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Awaiting payment',
  paid: 'Payment received',
  preparing: 'Preparing',
  packed: 'Packed',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivered: 'Delivered',
  completed: 'Received',
  cancelled: 'Cancelled',
  payment_failed: 'Payment failed',
  refunded: 'Refunded',
};

/** The tracking steps shown on the timeline, in order */
export const TRACKING_STEPS: OrderStatus[] = [
  'pending_payment', 'paid', 'preparing', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'completed',
];

/** Next shipment step the supplier (or admin) can move an order to */
export const NEXT_SHIPMENT_STEP: Partial<Record<OrderStatus, OrderStatus>> = {
  paid: 'preparing',
  preparing: 'packed',
  packed: 'shipped',
  shipped: 'out_for_delivery',
  out_for_delivery: 'delivered',
};

/** Button text for moving to a step */
export const STEP_ACTION: Partial<Record<OrderStatus, string>> = {
  preparing: 'Start preparing',
  packed: 'Mark as packed',
  shipped: 'Mark as shipped',
  out_for_delivery: 'Mark out for delivery',
  delivered: 'Mark as delivered',
};

export const RECEIVABLE: OrderStatus[] = ['shipped', 'out_for_delivery', 'delivered'];

export function orderStatusTone(status: string): string {
  switch (status) {
    case 'pending_payment':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'paid':
    case 'preparing':
    case 'packed':
      return 'bg-blue-500/15 text-blue-300 border-blue-500/30';
    case 'shipped':
    case 'out_for_delivery':
      return 'bg-signal/15 text-signal border-signal/40';
    case 'delivered':
    case 'completed':
      return 'bg-green-500/15 text-green-400 border-green-500/30';
    case 'cancelled':
    case 'payment_failed':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    default:
      return 'bg-slate-500/15 text-slate-300 border-slate-500/30';
  }
}

export function formatAddress(o: {
  ship_address1?: string | null;
  ship_address2?: string | null;
  ship_city?: string | null;
  ship_district?: string | null;
  ship_postal_code?: string | null;
}): string[] {
  return [
    o.ship_address1,
    o.ship_address2,
    [o.ship_city, o.ship_postal_code].filter(Boolean).join(' '),
    o.ship_district ? `${o.ship_district} District, Sri Lanka` : null,
  ].filter((l): l is string => Boolean(l));
}
