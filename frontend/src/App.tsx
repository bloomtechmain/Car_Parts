import { useEffect } from 'react';
import { RouterProvider } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { router } from './router';
import Preloader from './components/layout/Preloader';
import api from './services/api';
import { useAuthStore } from './store/authStore';

/**
 * On load, ask the server who is signed in (the session is an httpOnly cookie the page can't read).
 * A revoked/expired session clears the remembered user; a valid one refreshes it.
 */
function useSessionSync() {
  useEffect(() => {
    if (!useAuthStore.getState().user) return;
    api.get('/api/auth/me')
      .then((res) => useAuthStore.getState().setUser(res.data))
      .catch((err) => {
        if (err?.response?.status === 401) useAuthStore.getState().setUser(null);
      });
  }, []);
}

export default function App() {
  useSessionSync();
  return (
    <>
      <Preloader />
      <RouterProvider router={router} />
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#161511',
            color: '#e9e3d6',
            border: '1px solid #2d2a24',
            borderRadius: 0,
            fontSize: 14,
          },
          success: { iconTheme: { primary: '#ff5a1f', secondary: '#0f0e0c' } },
          error: { iconTheme: { primary: '#ef4444', secondary: '#ffffff' } },
        }}
      />
    </>
  );
}
