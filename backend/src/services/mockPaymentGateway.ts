import crypto from 'crypto';

/**
 * SANDBOX payment gateway — a stand-in for a real provider (Stripe, PayHere, …).
 * No money moves and nothing leaves the server. The full card number and CVC are never stored
 * or logged: only the brand, the last 4 digits and a generated transaction reference are kept.
 *
 * Test cards (any future expiry, any 3-digit CVC):
 *   4242 4242 4242 4242  → approved
 *   5555 5555 5555 4444  → approved (Mastercard)
 *   4000 0000 0000 0002  → declined
 *   4000 0000 0000 9995  → declined: insufficient funds
 * Any other number that passes the Luhn check is approved.
 */

export interface CardInput {
  card_number: string;
  exp_month: number;
  exp_year: number;
  cvc: string;
  cardholder_name: string;
}

export type ChargeResult =
  | { ok: true; reference: string; brand: string; last4: string }
  | { ok: false; error: string; brand?: string; last4?: string };

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

function cardBrand(digits: string): string {
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(digits)) return 'Mastercard';
  if (/^3[47]/.test(digits)) return 'Amex';
  return 'Card';
}

const DECLINES: Record<string, string> = {
  '4000000000000002': 'Your card was declined.',
  '4000000000009995': 'Your card has insufficient funds.',
};

export function chargeCard(card: CardInput, _amount: number): ChargeResult {
  const digits = card.card_number.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits) || !luhnValid(digits)) {
    return { ok: false, error: 'The card number is not valid.' };
  }
  const brand = cardBrand(digits);
  const last4 = digits.slice(-4);

  const now = new Date();
  const year = card.exp_year < 100 ? 2000 + card.exp_year : card.exp_year;
  // Card is valid until the end of its expiry month
  if (year < now.getFullYear() || (year === now.getFullYear() && card.exp_month < now.getMonth() + 1)) {
    return { ok: false, error: 'Your card has expired.', brand, last4 };
  }
  const cvcLen = brand === 'Amex' ? 4 : 3;
  if (!new RegExp(`^\\d{${cvcLen}}$`).test(card.cvc)) {
    return { ok: false, error: 'The security code (CVC) is not valid.', brand, last4 };
  }
  if (DECLINES[digits]) return { ok: false, error: DECLINES[digits], brand, last4 };

  const reference = `PAY-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  return { ok: true, reference, brand, last4 };
}
