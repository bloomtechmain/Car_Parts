import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { z } from 'zod';
import pool from '../config/db';
import { AuthRequest, AuthUser, Role } from '../types';
import {
  sendSupplierApplicationToAdmin,
  sendVerificationEmail,
  sendAccountLockedEmail,
} from '../services/emailService';
import { issueSession, clearSession, verifySession, SESSION_COOKIE } from '../services/session';
import { passwordProblem } from '../services/passwordPolicy';
import { audit } from '../services/auditService';
import { maskEmail } from '../services/escape';
import { checkOtp, decryptSecret, encryptSecret, newMfaSecret } from '../services/mfaService';
import { releaseHeldTickets } from '../services/ticketService';

const MAX_FAILED_LOGINS = 10;
const LOCK_MINUTES = 15;
// Compared against when the account doesn't exist, so the response time is the same (B-04/B-05)
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

function publicUser(u: Record<string, any>): AuthUser {
  return {
    id: u.id,
    email: u.email,
    role: u.role,
    company_name: u.company_name ?? null,
    is_main_admin: u.role === 'admin' && u.is_main_admin === true,
    mfa_enabled: u.mfa_enabled === true,
    email_verified: u.email_verified !== false,
  };
}

function firstError(err: z.ZodError): string {
  return err.issues[0]?.message || 'Invalid input';
}

/* ───────────────────────── Login ───────────────────────── */

const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(200),
  // F-02: the account type is chosen explicitly; the password no longer decides which account opens
  role: z.enum(['customer', 'supplier', 'admin']).default('customer'),
  otp: z.string().max(12).optional(),
});

async function registerFailure(req: Request, u: { id: number; email: string }): Promise<void> {
  const r = await pool.query(
    `UPDATE users SET failed_logins = failed_logins + 1,
            locked_until = CASE WHEN failed_logins + 1 >= $2 THEN NOW() + ($3 || ' minutes')::interval ELSE locked_until END
     WHERE id = $1 RETURNING failed_logins`,
    [u.id, MAX_FAILED_LOGINS, String(LOCK_MINUTES)]
  );
  const n = r.rows[0]?.failed_logins ?? 0;
  if (n === MAX_FAILED_LOGINS) {
    await audit(req, 'auth.account_locked', u.id, { failed_logins: n }, null);
    sendAccountLockedEmail(u.email, LOCK_MINUTES).catch((err) => console.error('Lock email error:', err.message));
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid input' });
    return;
  }
  const { email, password, role, otp } = parsed.data;

  // The login form has no Admin option: admin emails sign in from the normal form.
  // The selected account type wins if the same email also exists as a customer/supplier.
  const result = await pool.query(
    `SELECT * FROM users WHERE LOWER(email) = LOWER($1) AND role IN ($2, 'admin')
      ORDER BY (role = $2) DESC LIMIT 1`,
    [email, role]
  );
  const u = result.rows[0];

  if (u?.locked_until && new Date(u.locked_until) > new Date()) {
    res.status(429).json({ error: `Too many failed attempts. Please try again in ${LOCK_MINUTES} minutes.` });
    return;
  }

  const ok = await bcrypt.compare(password, u?.password_hash ?? DUMMY_HASH);
  if (!u || !ok) {
    if (u) await registerFailure(req, u);
    await audit(req, 'auth.login_failed', null, { email: maskEmail(email), role }, null);
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }

  // Correct password but the supplier application isn't approved (yet)
  if (u.role === 'supplier' && u.approval_status === 'pending') {
    res.status(403).json({ error: 'Your supplier account is waiting for admin approval. We will email you once it is approved.' });
    return;
  }
  if (u.role === 'supplier' && u.approval_status === 'rejected') {
    res.status(403).json({ error: 'Your supplier application was not approved. Please contact us for details.' });
    return;
  }
  if (!u.is_active) {
    res.status(403).json({ error: 'This account is not active. Please contact us.' });
    return;
  }

  // Admin two-step verification
  let mfaPassed = false;
  if (u.role === 'admin' && u.mfa_enabled) {
    if (!otp) {
      res.json({ mfa_required: true });
      return;
    }
    const step = checkOtp(otp, decryptSecret(u.mfa_secret));
    if (step === null || (u.mfa_last_step && step <= Number(u.mfa_last_step))) {
      await registerFailure(req, u);
      await audit(req, 'auth.mfa_failed', u.id, undefined, u.id);
      res.status(401).json({ error: 'Invalid or already used verification code', mfa_required: true });
      return;
    }
    await pool.query('UPDATE users SET mfa_last_step = $1 WHERE id = $2', [step, u.id]);
    mfaPassed = true;
  }

  await pool.query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [u.id]);
  issueSession(res, { id: u.id, role: u.role, tv: u.token_version, mfa: mfaPassed });
  await audit(req, 'auth.login', u.id, { role: u.role, mfa: mfaPassed }, u.id);
  res.json({ user: publicUser(u) });
}

/* ───────────────────────── Logout ───────────────────────── */

/** Revokes every session of the user (token_version bump) and clears the cookie (C-05). */
export async function logout(req: Request, res: Response): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    try {
      const claims = verifySession(token);
      await pool.query(
        'UPDATE users SET token_version = token_version + 1 WHERE id = $1 AND token_version = $2',
        [claims.id, claims.tv]
      );
      await audit(req, 'auth.logout', claims.id, undefined, claims.id);
    } catch {
      /* expired/invalid cookie — just clear it */
    }
  }
  clearSession(res);
  res.json({ message: 'Logged out' });
}

/* ───────────────────────── Customer registration + email verification ───────────────────────── */

const registerSchema = z.object({
  email: z.string().trim().email('Enter a valid email').max(255),
  phone: z.string().trim().min(7, 'Enter a valid phone number').max(50),
  password: z.string().min(1, 'Password is required').max(200),
});

async function createEmailVerification(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(
    `UPDATE users SET email_verify_hash = $1, email_verify_expires = NOW() + INTERVAL '24 hours' WHERE id = $2`,
    [sha256(token), userId]
  );
  return token;
}

export async function registerCustomer(req: Request, res: Response): Promise<void> {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }
  const { email, phone, password } = parsed.data;

  const problem = await passwordProblem(password, 'customer', email);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }

  const hash = await bcrypt.hash(password, 12);
  let user;
  try {
    const result = await pool.query(
      `INSERT INTO users (email, password_hash, role, phone, email_verified)
       VALUES ($1, $2, 'customer', $3, false)
       RETURNING *`,
      [email, hash, phone]
    );
    user = result.rows[0];
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      res.status(409).json({ error: 'A customer account with this email already exists. Please log in.' });
      return;
    }
    throw err;
  }

  const token = await createEmailVerification(user.id);
  sendVerificationEmail(user.email, token).catch((err) => console.error('Verification email error:', err.message));
  issueSession(res, { id: user.id, role: 'customer', tv: user.token_version, mfa: false });
  await audit(req, 'auth.register', user.id, { role: 'customer' }, user.id);
  res.status(201).json({ user: publicUser(user) });
}

/** POST /api/auth/verify-email { token } — from the link in the verification email */
export async function verifyEmail(req: Request, res: Response): Promise<void> {
  const parsed = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'This verification link is invalid or has expired.' });
    return;
  }
  const r = await pool.query(
    `UPDATE users SET email_verified = true, email_verify_hash = NULL, email_verify_expires = NULL
     WHERE email_verify_hash = $1 AND email_verify_expires > NOW()
     RETURNING id`,
    [sha256(parsed.data.token)]
  );
  if (!r.rows[0]) {
    res.status(400).json({ error: 'This verification link is invalid or has expired.' });
    return;
  }
  const released = await releaseHeldTickets(r.rows[0].id);
  await audit(req, 'auth.email_verified', r.rows[0].id, { released_requests: released }, r.rows[0].id);
  res.json({ message: 'Email verified', released_requests: released });
}

/** POST /api/auth/resend-verification — logged-in, unverified customer */
export async function resendVerification(req: AuthRequest, res: Response): Promise<void> {
  if (req.user!.email_verified) {
    res.status(400).json({ error: 'Your email is already verified.' });
    return;
  }
  const token = await createEmailVerification(req.user!.id);
  await sendVerificationEmail(req.user!.email, token);
  res.json({ message: 'Verification email sent' });
}

/* ───────────────────────── Supplier application ───────────────────────── */

const supplierRegisterSchema = z.object({
  company_name: z.string().trim().min(2, 'Enter your company name').max(255),
  email: z.string().trim().email('Enter a valid email').max(255),
  phone: z.string().trim().min(7, 'Enter a valid phone number').max(50),
  address: z.string().trim().min(3, 'Enter your business address').max(500),
  business_details: z.string().trim().max(2000).optional(),
  password: z.string().min(1, 'Password is required').max(200),
});

// F-10: the same answer whether or not the email already has a supplier account
const APPLICATION_RECEIVED = 'Application received. If it can be accepted, we will email you once an admin has reviewed it.';

/** POST /api/auth/register-supplier — a supplier applies; the account stays locked until an admin approves it. */
export async function registerSupplier(req: Request, res: Response): Promise<void> {
  const parsed = supplierRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return;
  }
  const d = parsed.data;

  const problem = await passwordProblem(d.password, 'supplier', d.email);
  if (problem) {
    res.status(400).json({ error: problem });
    return;
  }

  const existing = await pool.query(
    `SELECT id, approval_status FROM users WHERE LOWER(email) = LOWER($1) AND role = 'supplier'`,
    [d.email]
  );
  const prev = existing.rows[0];
  if (prev && prev.approval_status !== 'rejected') {
    // Already approved or pending: change nothing, answer exactly like a new application
    await audit(req, 'auth.supplier_apply_duplicate', prev.id, undefined, null);
    res.status(201).json({ message: APPLICATION_RECEIVED });
    return;
  }

  const hash = await bcrypt.hash(d.password, 12);
  try {
    if (prev) {
      // Previously rejected — re-apply with the new details
      await pool.query(
        `UPDATE users SET password_hash = $1, company_name = $2, phone = $3, address = $4, business_details = $5,
                is_active = false, approval_status = 'pending', reviewed_at = NULL, rejection_reason = NULL,
                created_at = NOW(), token_version = token_version + 1
         WHERE id = $6`,
        [hash, d.company_name, d.phone, d.address, d.business_details || null, prev.id]
      );
    } else {
      await pool.query(
        `INSERT INTO users (email, password_hash, role, company_name, phone, address, business_details, is_active, approval_status)
         VALUES ($1, $2, 'supplier', $3, $4, $5, $6, false, 'pending')`,
        [d.email, hash, d.company_name, d.phone, d.address, d.business_details || null]
      );
    }
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      res.status(201).json({ message: APPLICATION_RECEIVED });
      return;
    }
    throw err;
  }

  await audit(req, 'auth.supplier_apply', null, { email: maskEmail(d.email) }, null);
  res.status(201).json({ message: APPLICATION_RECEIVED });
  sendSupplierApplicationToAdmin({
    company_name: d.company_name,
    email: d.email,
    phone: d.phone,
    address: d.address,
    business_details: d.business_details || '',
  }).catch((err) => console.error('Supplier application email error:', err.message));
}

/* ───────────────────────── Session info ───────────────────────── */

export async function getMe(req: AuthRequest, res: Response): Promise<void> {
  res.json({ ...req.user, mfa_passed: req.session?.mfa === true });
}

/* ───────────────────────── Admin two-step verification setup ───────────────────────── */

/** POST /api/auth/mfa/setup — returns a QR code for an authenticator app */
export async function mfaSetup(req: AuthRequest, res: Response): Promise<void> {
  if (req.user!.mfa_enabled) {
    res.status(400).json({ error: 'Two-step verification is already enabled.' });
    return;
  }
  const { secret, otpauth, qr } = await newMfaSecret(req.user!.email);
  await pool.query('UPDATE users SET mfa_pending_secret = $1 WHERE id = $2', [encryptSecret(secret), req.user!.id]);
  res.json({ qr, otpauth, secret });
}

/** POST /api/auth/mfa/enable { otp } — confirms the first code and turns MFA on */
export async function mfaEnable(req: AuthRequest, res: Response): Promise<void> {
  const parsed = z.object({ otp: z.string().max(12) }).safeParse(req.body);
  const r = await pool.query('SELECT mfa_pending_secret, mfa_enabled FROM users WHERE id = $1', [req.user!.id]);
  const row = r.rows[0];
  if (!parsed.success || !row?.mfa_pending_secret || row.mfa_enabled) {
    res.status(400).json({ error: 'Start the setup again.' });
    return;
  }
  const secret = decryptSecret(row.mfa_pending_secret);
  const step = checkOtp(parsed.data.otp, secret);
  if (step === null) {
    res.status(400).json({ error: 'That code is not correct. Check the time on your phone and try again.' });
    return;
  }
  const upd = await pool.query(
    `UPDATE users SET mfa_secret = mfa_pending_secret, mfa_pending_secret = NULL, mfa_enabled = true,
            mfa_last_step = $2, token_version = token_version + 1
     WHERE id = $1 RETURNING *`,
    [req.user!.id, step]
  );
  const u = upd.rows[0];
  issueSession(res, { id: u.id, role: u.role as Role, tv: u.token_version, mfa: true });
  await audit(req, 'auth.mfa_enabled', u.id);
  res.json({ user: publicUser(u) });
}
