import axios from 'axios';
import { useAuthStore } from '../store/authStore';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? '',
  // Send the httpOnly session cookie (F-07)
  withCredentials: true,
  // Required by the server on every state-changing request (CSRF defence, C-07)
  headers: { 'X-Requested-With': 'XMLHttpRequest' },
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    const url = String(error.config?.url || '');
    // A wrong password on the login/register forms is a normal 401 — don't bounce the page
    const isAuthCall = url.includes('/api/auth/');
    if (error.response?.status === 401 && !isAuthCall) {
      useAuthStore.getState().setUser(null);
      const next = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/dashboard/login?next=${next}`;
    }
    // Admin session without two-step verification → setup / verification screen
    const code = error.response?.data?.code;
    if (error.response?.status === 403 && (code === 'MFA_SETUP_REQUIRED' || code === 'MFA_REQUIRED')) {
      if (!window.location.pathname.startsWith('/dashboard/admin/security')) {
        window.location.href = '/dashboard/admin/security';
      }
    }
    return Promise.reject(error);
  }
);

/** Error message from an API error, or a fallback */
export function apiError(err: unknown, fallback: string): string {
  const msg = err && typeof err === 'object' && 'response' in err
    ? (err as { response?: { data?: { error?: string } } }).response?.data?.error
    : undefined;
  return msg || fallback;
}

export default api;
