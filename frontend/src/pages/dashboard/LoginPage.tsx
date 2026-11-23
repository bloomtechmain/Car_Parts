import { useState } from 'react';
import { useNavigate, Link, Navigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'framer-motion';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import Button from '../../components/ui/Button';
import Logo from '../../components/ui/Logo';
import { MaskLines } from '../../components/ui/Reveal';
import api, { apiError } from '../../services/api';
import { cn } from '../../utils/cn';
import { useAuthStore } from '../../store/authStore';
import { PHOTOS } from '../../constants/brand';
import { safeNext, afterLoginPath } from '../../utils/authRedirect';

const schema = z.object({
  email: z.string().email('Valid email required'),
  password: z.string().min(1, 'Password is required'),
});

type FormData = z.infer<typeof schema>;
// Admins sign in from either option — the server recognises admin emails.
type AccountType = 'customer' | 'supplier';

const ACCOUNT_TYPES: { value: AccountType; label: string }[] = [
  { value: 'customer', label: 'Customer' },
  { value: 'supplier', label: 'Supplier' },
];

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = safeNext(searchParams.get('next'));
  // Coming from an order email: which account to log in with (masked, e.g. "ni***@gmail.com")
  const nextParams = new URLSearchParams(next?.split('?')[1] ?? '');
  const accountHint = searchParams.get('hint') ?? nextParams.get('hint');
  const wrongAccount = searchParams.get('reason') === 'wrong-account';
  const fromOrder = Boolean(nextParams.get('ticket'));
  const login = useAuthStore((s) => s.login);
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(false);
  // Supplier links (e.g. /dashboard/supplier/...) preselect the right account type
  const [accountType, setAccountType] = useState<AccountType>(
    next?.startsWith('/dashboard/supplier') ? 'supplier' : 'customer'
  );
  // Admin two-step verification: after a correct password the server asks for the 6-digit code
  const [otpStep, setOtpStep] = useState<FormData | null>(null);
  const [otp, setOtp] = useState('');

  const { register, handleSubmit, formState: { errors } } = useForm<FormData>({
    resolver: zodResolver(schema),
  });

  // Already signed in (e.g. came back from the public website) — skip the login form
  if (user) {
    return <Navigate to={afterLoginPath(user.role, next)} replace />;
  }

  const signIn = async (data: FormData, code?: string) => {
    setLoading(true);
    try {
      const res = await api.post('/api/auth/login', { ...data, role: accountType, ...(code ? { otp: code } : {}) });
      if (res.data.mfa_required) {
        setOtpStep(data);
        return;
      }
      login({ ...res.data.user, mfa_passed: Boolean(code) });
      if (res.data.user.role === 'admin' && !code) {
        navigate('/dashboard/admin/security', { replace: true });
      } else {
        navigate(afterLoginPath(res.data.user.role, next), { replace: true });
      }
    } catch (err: unknown) {
      toast.error(apiError(err, 'Invalid email or password'));
      if (code) setOtp('');
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = (data: FormData) => signIn(data);

  return (
    <div className="grid min-h-screen bg-ink lg:grid-cols-2">
      {/* photo side */}
      <div className="relative hidden overflow-hidden lg:block">
        <motion.div
          initial={{ scale: 1.2 }}
          animate={{ scale: 1 }}
          transition={{ duration: 2, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: `url(${PHOTOS.toolWall})` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/50 to-ink/30" />
        <div className="absolute inset-x-0 bottom-0 p-12">
          <p className="label mb-6 text-signal">Customers · Suppliers · Admin</p>
          <h2 className="display text-[clamp(3rem,5vw,5rem)] text-bone">
            <MaskLines animateOnMount delay={0.3} lines={['Requests in.', 'Quotes out.']} />
          </h2>
        </div>
      </div>

      {/* form side */}
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <Link to="/" className="group inline-flex items-center gap-2 text-sm text-steel hover:text-bone">
            <ArrowLeft size={14} className="transition-transform group-hover:-translate-x-1" />
            Back to site
          </Link>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto my-auto w-full max-w-sm py-16"
        >
          <p className="label mb-4 text-steel">Sign in</p>
          <h1 className="display mb-4 text-6xl text-bone">Welcome back.</h1>
          <p className="mb-10 text-sm text-steel">
            Choose your account type, then sign in.
          </p>

          {(wrongAccount || fromOrder) && (
            <div role="status" className="mb-8 border-l-2 border-signal bg-ink-2 px-4 py-3 text-sm text-steel">
              <p className="text-bone">
                {wrongAccount ? 'That order belongs to a different account.' : 'Log in to see your order.'}
              </p>
              <p className="mt-1">
                Please sign in with the customer account used for this order
                {accountHint ? <> — <span className="font-mono text-signal">{accountHint}</span></> : null}.
              </p>
            </div>
          )}

          {otpStep ? (
            <form
              onSubmit={(e) => { e.preventDefault(); signIn(otpStep, otp.replace(/\s/g, '')); }}
              className="space-y-8"
            >
              <div className="flex gap-3 border-l-2 border-signal bg-ink-2 px-4 py-3 text-sm text-steel">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-signal" />
                <p>Enter the 6-digit code from your authenticator app.</p>
              </div>
              <div>
                <label className="field-label">Verification code</label>
                <input
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^\d ]/g, '').slice(0, 7))}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  placeholder="123 456"
                  className="input-base font-mono tracking-[0.3em]"
                  autoFocus
                />
              </div>
              <Button type="submit" size="lg" className="w-full" loading={loading} arrow disabled={otp.replace(/\s/g, '').length !== 6}>
                {loading ? 'Checking' : 'Verify & sign in'}
              </Button>
              <button type="button" onClick={() => { setOtpStep(null); setOtp(''); }} className="text-sm text-steel hover:text-bone">
                ← Back
              </button>
            </form>
          ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-8">
            <div>
              <label className="field-label">Account type</label>
              <div role="radiogroup" className="grid grid-cols-2 border border-ink-line">
                {ACCOUNT_TYPES.map((t) => (
                  <button
                    key={t.value}
                    type="button"
                    role="radio"
                    aria-checked={accountType === t.value}
                    onClick={() => setAccountType(t.value)}
                    className={cn(
                      'py-2.5 text-sm transition-colors',
                      accountType === t.value ? 'bg-signal font-semibold text-ink' : 'text-steel hover:text-bone',
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="field-label">Email</label>
              <input {...register('email')} type="email" placeholder="you@example.com" className="input-base" autoFocus />
              {errors.email && <p className="field-error">{errors.email.message}</p>}
            </div>

            <div>
              <label className="field-label">Password</label>
              <input {...register('password')} type="password" placeholder="••••••••" className="input-base" />
              {errors.password && <p className="field-error">{errors.password.message}</p>}
            </div>

            <Button type="submit" size="lg" className="w-full" loading={loading} arrow>
              {loading ? 'Signing in' : 'Sign in'}
            </Button>
          </form>
          )}

          <div className="mt-10 space-y-3 border-t border-ink-line pt-6 text-sm text-steel">
            <p>
              Need a part and no account yet?{' '}
              <Link to={next ? `/register?next=${encodeURIComponent(next)}` : '/register'} className="link-draw text-signal">
                Create a customer account
              </Link>
            </p>
            <p>
              Not a supplier yet?{' '}
              <Link to="/supplier/register" className="link-draw text-bone">
                Apply for a supplier account
              </Link>
            </p>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
