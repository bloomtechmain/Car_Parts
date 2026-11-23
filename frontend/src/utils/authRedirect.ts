/**
 * Only allow in-app redirects (e.g. /find-parts), never another site (F-11 open redirect).
 * Rejects "//evil.com", "/\evil.com" (browsers treat "\" like "/"), control characters and
 * anything that would parse to a different origin.
 */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith('/') || next.startsWith('//')) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return null;
  try {
    const url = new URL(next, window.location.origin);
    if (url.origin !== window.location.origin) return null;
    return url.pathname + url.search + url.hash;
  } catch {
    return null;
  }
}

/** Where to go after signing in: customers return to what they were doing, staff go to their dashboard */
export function afterLoginPath(role: string, next: string | null): string {
  if (role === 'customer' && next && !next.startsWith('/dashboard/admin') && !next.startsWith('/dashboard/supplier')) {
    return next;
  }
  if (next && next.startsWith(`/dashboard/${role}`)) return next;
  return `/dashboard/${role}`;
}
