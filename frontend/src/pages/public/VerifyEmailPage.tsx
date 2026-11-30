import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import Button from '../../components/ui/Button';
import Logo from '../../components/ui/Logo';
import Spinner from '../../components/ui/Spinner';
import api, { apiError } from '../../services/api';
import { useAuthStore } from '../../store/authStore';

/** Landing page for the link in the "Verify your email" message. */
export default function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const { user, setUser } = useAuthStore();
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [released, setReleased] = useState(0);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return; // StrictMode runs effects twice — the link works only once
    sent.current = true;
    api.post('/api/auth/verify-email', { token })
      .then((res) => {
        setReleased(res.data.released_requests ?? 0);
        setState('ok');
        const current = useAuthStore.getState().user;
        if (current?.role === 'customer') setUser({ ...current, email_verified: true });
      })
      .catch((err) => {
        setMessage(apiError(err, 'This verification link is invalid or has expired.'));
        setState('error');
      });
  }, [token, setUser]);

  return (
    <div className="flex min-h-screen flex-col bg-ink px-6 py-8">
      <Logo />
      <div className="mx-auto my-auto w-full max-w-md py-16 text-center">
        {state === 'loading' && <Spinner />}
        {state === 'ok' && (
          <>
            <CheckCircle2 className="mx-auto mb-6 text-signal" size={48} />
            <h1 className="display mb-4 text-5xl text-bone">Email verified.</h1>
            <p className="mb-10 text-steel">
              {released > 0
                ? `Thanks! ${released === 1 ? 'Your request has' : `Your ${released} requests have`} now been sent to suppliers.`
                : 'Thanks! You can now send part requests.'}
            </p>
            <Link to={user?.role === 'customer' ? '/dashboard/customer' : '/dashboard/login'}>
              <Button size="lg" arrow>{user?.role === 'customer' ? 'Go to My requests' : 'Sign in'}</Button>
            </Link>
          </>
        )}
        {state === 'error' && (
          <>
            <XCircle className="mx-auto mb-6 text-red-400" size={48} />
            <h1 className="display mb-4 text-5xl text-bone">Link not valid.</h1>
            <p className="mb-10 text-steel">{message} Sign in and use “Resend email” on My requests to get a new link.</p>
            <Link to="/dashboard/customer"><Button size="lg" arrow>My requests</Button></Link>
          </>
        )}
      </div>
    </div>
  );
}
