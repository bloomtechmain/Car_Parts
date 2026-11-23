import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, ShieldAlert, KeyRound } from 'lucide-react';
import toast from 'react-hot-toast';
import DashboardLayout from '../../components/layout/DashboardLayout';
import Button from '../../components/ui/Button';
import Spinner from '../../components/ui/Spinner';
import api, { apiError } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { formatDateTime } from '../../utils/formatters';
import type { User } from '../../types';

interface AuditEntry {
  id: number;
  action: string;
  target: string | null;
  ip: string | null;
  meta: Record<string, unknown> | null;
  created_at: string;
  actor_email: string | null;
  actor_role: string | null;
}

/**
 * Admin two-step verification (TOTP) setup, and — for the main admin — the security audit log.
 * Admin API calls are refused until two-step verification is set up and passed.
 */
export default function AdminSecurityPage() {
  const navigate = useNavigate();
  const { login } = useAuthStore();
  const [me, setMe] = useState<User | null>(null);
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    api.get('/api/auth/me').then((res) => setMe(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (me?.is_main_admin && me.mfa_passed) {
      api.get('/api/admin/audit-log?limit=200').then((res) => setAudit(res.data.entries)).catch(() => setAudit([]));
    }
  }, [me]);

  const startSetup = async () => {
    setBusy(true);
    try {
      const res = await api.post('/api/auth/mfa/setup');
      setSetup({ qr: res.data.qr, secret: res.data.secret });
    } catch (err) {
      toast.error(apiError(err, 'Could not start the setup'));
    } finally {
      setBusy(false);
    }
  };

  const enable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.post('/api/auth/mfa/enable', { otp: code.replace(/\s/g, '') });
      login({ ...res.data.user, mfa_passed: true });
      toast.success('Two-step verification is on');
      navigate('/dashboard/admin', { replace: true });
    } catch (err) {
      toast.error(apiError(err, 'That code is not correct'));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  if (!me) {
    return (
      <DashboardLayout>
        <div className="flex justify-center py-20"><Spinner /></div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="max-w-3xl">
        <h1 className="mb-2 text-2xl font-semibold text-white">Account security</h1>
        <p className="mb-8 text-sm text-slate-400">
          Admin accounts must use two-step verification: your password plus a 6-digit code from an authenticator app
          (Google Authenticator, Microsoft Authenticator, Authy…).
        </p>

        {me.mfa_enabled && me.mfa_passed && (
          <div className="mb-10 flex items-start gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5">
            <ShieldCheck className="mt-0.5 shrink-0 text-emerald-400" size={20} />
            <div>
              <p className="font-medium text-white">Two-step verification is on</p>
              <p className="mt-1 text-sm text-slate-400">
                Lost your phone? The main admin can reset it from the server:
                <code className="ml-1 rounded bg-navy-light px-1.5 py-0.5 text-xs text-slate-300">npx tsx src/scripts/createAdmin.ts you@domain --reset-mfa</code>
              </p>
            </div>
          </div>
        )}

        {me.mfa_enabled && !me.mfa_passed && (
          <div className="mb-10 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-5">
            <ShieldAlert className="mt-0.5 shrink-0 text-amber-400" size={20} />
            <p className="text-sm text-slate-300">This session did not pass two-step verification. Please sign out and sign in again with your code.</p>
          </div>
        )}

        {!me.mfa_enabled && (
          <div className="mb-10 rounded-xl border border-navy-border bg-navy-card p-6">
            <div className="mb-4 flex items-center gap-2 text-white">
              <KeyRound size={18} className="text-gold" />
              <span className="font-medium">Set up two-step verification</span>
            </div>
            {!setup ? (
              <>
                <p className="mb-5 text-sm text-slate-400">You need to do this once before you can use the admin desk.</p>
                <Button onClick={startSetup} loading={busy}>Start setup</Button>
              </>
            ) : (
              <form onSubmit={enable} className="grid gap-6 sm:grid-cols-[200px_1fr]">
                <img src={setup.qr} alt="QR code for your authenticator app" className="h-[200px] w-[200px] rounded-lg bg-white p-2" />
                <div>
                  <ol className="mb-5 list-decimal space-y-2 pl-5 text-sm text-slate-300">
                    <li>Open your authenticator app and scan the QR code.</li>
                    <li>
                      Can't scan? Enter this key:
                      <code className="mt-1 block break-all rounded bg-navy-light px-2 py-1 font-mono text-xs text-gold">{setup.secret}</code>
                    </li>
                    <li>Type the 6-digit code the app shows.</li>
                  </ol>
                  <input
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 7))}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123 456"
                    className="input-base mb-4 font-mono tracking-[0.3em]"
                    autoFocus
                  />
                  <Button type="submit" loading={busy} disabled={code.replace(/\s/g, '').length !== 6}>Turn on</Button>
                </div>
              </form>
            )}
          </div>
        )}

        {me.is_main_admin && me.mfa_passed && (
          <section>
            <h2 className="mb-3 text-lg font-semibold text-white">Audit log</h2>
            <p className="mb-4 text-sm text-slate-400">Sign-ins, failed sign-ins, price changes, options sent, user changes — latest 200.</p>
            {audit === null ? (
              <Spinner />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-navy-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-navy-light text-slate-400">
                    <tr>
                      <th className="px-3 py-2">When</th>
                      <th className="px-3 py-2">Who</th>
                      <th className="px-3 py-2">Action</th>
                      <th className="px-3 py-2">Target</th>
                      <th className="px-3 py-2">IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {audit.map((a) => (
                      <tr key={a.id} className="border-t border-navy-border text-slate-300">
                        <td className="whitespace-nowrap px-3 py-2">{formatDateTime(a.created_at)}</td>
                        <td className="px-3 py-2">{a.actor_email ? `${a.actor_email} (${a.actor_role})` : '—'}</td>
                        <td className="px-3 py-2 font-mono">{a.action}</td>
                        <td className="px-3 py-2">{a.target ?? ''}</td>
                        <td className="px-3 py-2 font-mono">{a.ip ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>
    </DashboardLayout>
  );
}
