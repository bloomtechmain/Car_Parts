/**
 * Anonymity guard (F-05): customers and suppliers must never be able to pass contact details
 * to each other through free-text fields (part description, supplier notes, VIN, ...).
 */

const PATTERNS: { re: RegExp; what: string }[] = [
  // Sri Lankan numbers: 0771234567, 077 123 4567, +94 77 123 4567, 0094-11-2345678
  { re: /(?:\+|\b00)?\b(?:94|0)[\s().-]*[1-9](?:[\s().-]*\d){8}\b/, what: 'a phone number' },
  // International numbers written with + and 9+ digits
  { re: /\+\d(?:[\s().-]*\d){8,}/, what: 'a phone number' },
  // A run of 9+ digits with no separators (but not a year list like "2010 2011 2012")
  { re: /\b\d{9,}\b/, what: 'a phone number' },
  // Spelled-out / obfuscated phone numbers like "zero seven seven ..."
  { re: /\b(?:zero|one|two|three|four|five|six|seven|eight|nine)(?:[\s,.-]+(?:zero|one|two|three|four|five|six|seven|eight|nine)){6,}\b/i, what: 'a phone number' },
  // Email addresses, including "name at gmail dot com"
  { re: /[\w.+-]+@[\w-]+\.[\w.]+/, what: 'an email address' },
  { re: /\b[\w.+-]+\s*[([]?\s*at\s*[)\]]?\s*[\w-]+\s*[([]?\s*dot\s*[)\]]?\s*(?:com|lk|net|org)\b/i, what: 'an email address' },
  // Links and messaging apps / social handles
  { re: /\bhttps?:\/\/|\bwww\.|\b[\w-]+\.(?:com|lk|net|org|io|me|app)\b/i, what: 'a link' },
  // ("signal" is deliberately not listed — "turn signal" is a car part)
  { re: /\b(?:whats\s?app|wa\.me|viber|telegram|t\.me|instagram|insta|facebook|fb\.com|messenger|tiktok|snapchat)\b/i, what: 'a messaging app or social media contact' },
  { re: /(?:^|\s)@[A-Za-z_][\w.]{2,}/, what: 'a social media handle' },
];

/** Returns a description of the contact detail found, or null when the text is clean. */
export function findContactInfo(text: string | null | undefined): string | null {
  if (!text) return null;
  for (const p of PATTERNS) if (p.re.test(text)) return p.what;
  return null;
}

/** Checks several fields; returns a user-facing error message or null. */
export function contactInfoError(fields: Record<string, string | null | undefined>): string | null {
  for (const [label, value] of Object.entries(fields)) {
    const what = findContactInfo(value);
    if (what) {
      return `Please remove ${what} from "${label}". For your privacy, contact details can't be shared — all communication goes through CarParts Finder.`;
    }
  }
  return null;
}
