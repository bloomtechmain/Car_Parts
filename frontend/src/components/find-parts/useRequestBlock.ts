import { useAuthStore } from '../../store/authStore';

/** Which notice (if any) blocks the current user from requesting. */
export function useRequestBlock(): 'admin' | 'supplier' | null {
  const { user } = useAuthStore();
  if (!user) return null;
  return user.role === 'admin' ? 'admin' : user.role === 'supplier' ? 'supplier' : null;
}
