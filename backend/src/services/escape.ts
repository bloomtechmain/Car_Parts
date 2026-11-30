/** HTML-escape a value before it goes into an email/HTML template (F-04). */
export function esc(v: unknown): string {
  return String(v ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!
  ));
}

/** Single-line text for email subjects / headers (no CR/LF header injection). */
export function oneLine(v: unknown, max = 200): string {
  return String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

/** "nimal@gmail.com" -> "ni***@gmail.com" — for logs, so PII is not written in clear. */
export function maskEmail(email: unknown): string {
  const s = String(email ?? '');
  const at = s.indexOf('@');
  if (at < 0) return s ? `${s.slice(0, 2)}***` : '';
  return `${s.slice(0, Math.min(2, at))}***${s.slice(at)}`;
}

/** "+94771234567" -> "*******4567" */
export function maskPhone(phone: unknown): string {
  const s = String(phone ?? '');
  return s.length <= 4 ? '****' : `${'*'.repeat(s.length - 4)}${s.slice(-4)}`;
}
