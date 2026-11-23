import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { User } from '../types';

/**
 * The session itself lives in an httpOnly cookie that JavaScript cannot read (security fix F-07).
 * This store only remembers WHO is signed in (non-secret profile info) so the UI can render
 * instantly; the server re-checks the session on every request and /api/auth/me on page load.
 */
interface AuthState {
  user: User | null;
  login: (user: User) => void;
  setUser: (user: User | null) => void;
  /** Ends the session on the server (revokes it everywhere) and forgets the user locally. */
  logout: () => void;
}

const API_URL = import.meta.env.VITE_API_URL ?? '';

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      login: (user) => set({ user }),
      setUser: (user) => set({ user }),
      logout: () => {
        set({ user: null });
        fetch(`${API_URL}/api/auth/logout`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'X-Requested-With': 'XMLHttpRequest' },
        }).catch(() => {});
      },
    }),
    {
      name: 'auth-user',
      partialize: (s) => ({ user: s.user }),
    }
  )
);

// Old versions stored the session token in localStorage — remove it (F-07)
try {
  localStorage.removeItem('auth-storage');
} catch {
  /* storage unavailable */
}
