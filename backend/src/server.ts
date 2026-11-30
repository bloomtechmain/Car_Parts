import 'dotenv/config';
// Must be first: makes Express 4 forward rejected promises from async handlers to the error
// handler instead of crashing the process with an unhandledRejection (F-09).
import 'express-async-errors';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import path from 'path';
import fs from 'fs';

import authRoutes from './routes/auth';
import ticketRoutes from './routes/tickets';
import supplierRoutes from './routes/supplier';
import adminRoutes from './routes/admin';
import customerRoutes from './routes/customer';
import fileRoutes from './routes/files';
import pool from './config/db';
import { jwtSecret } from './services/session';

async function runMigrations() {
  const migrations = [
    `ALTER TABLE supplier_replies ADD COLUMN IF NOT EXISTS delivery_days INT`,
    `ALTER TABLE supplier_replies ADD COLUMN IF NOT EXISTS admin_price NUMERIC(12,2)`,
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS options_token VARCHAR(64)`,
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS selected_reply_id INTEGER REFERENCES supplier_replies(id) ON DELETE SET NULL`,
    // ── Customer accounts ──
    // Allow the 'customer' role
    `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`,
    `ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'supplier', 'customer'))`,
    // One email may own several accounts of DIFFERENT roles (e.g. a customer and a supplier account)
    `ALTER TABLE users DROP CONSTRAINT IF EXISTS users_email_key`,
    `CREATE UNIQUE INDEX IF NOT EXISTS users_email_role_key ON users (LOWER(email), role)`,
    // Which customer account raised a ticket
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS customer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`,
    `CREATE INDEX IF NOT EXISTS idx_tickets_customer_user ON tickets(customer_user_id)`,
    // Which supplier replies were actually offered to the customer
    `ALTER TABLE supplier_replies ADD COLUMN IF NOT EXISTS sent_to_customer BOOLEAN NOT NULL DEFAULT false`,
    // ── Supplier self-registration (admin approval) ──
    // Existing suppliers (created by the admin) are 'approved'; self-registered ones start 'pending'
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved'`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS business_details TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS rejection_reason TEXT`,

    // ── Security hardening (Security_Testing_and_Fix_Plan.pdf) ──
    // F-06: revocable sessions
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INT NOT NULL DEFAULT 0`,
    // F-15: per-account lockout
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_logins INT NOT NULL DEFAULT 0`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ`,
    // F-14: main admin + TOTP two-step verification
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS is_main_admin BOOLEAN NOT NULL DEFAULT false`,
    `UPDATE users SET is_main_admin = true
       WHERE id = (SELECT MIN(id) FROM users WHERE role = 'admin')
         AND NOT EXISTS (SELECT 1 FROM users WHERE is_main_admin)`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_enabled BOOLEAN NOT NULL DEFAULT false`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_secret TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_pending_secret TEXT`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS mfa_last_step BIGINT`,
    // F-11: email verification (existing accounts are treated as verified; new customers start unverified)
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT true`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_hash CHAR(64)`,
    `ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verify_expires TIMESTAMPTZ`,
    // Requests from unverified accounts are held back from suppliers until the email is verified
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS held BOOLEAN NOT NULL DEFAULT false`,
    // F-08: selection tokens are stored hashed and expire. Existing raw tokens are hashed once.
    `ALTER TABLE tickets ADD COLUMN IF NOT EXISTS options_token_expires_at TIMESTAMPTZ`,
    `UPDATE tickets
       SET options_token = encode(sha256(convert_to(options_token, 'UTF8')), 'hex'),
           options_token_expires_at = NOW() + INTERVAL '14 days'
     WHERE options_token IS NOT NULL AND options_token_expires_at IS NULL`,
    // H-05: one reply per supplier per ticket, enforced by the database
    `CREATE UNIQUE INDEX IF NOT EXISTS supplier_replies_one_per_supplier ON supplier_replies (ticket_id, supplier_id)`,
    // K-02: audit trail
    `CREATE TABLE IF NOT EXISTS audit_log (
       id BIGSERIAL PRIMARY KEY,
       actor_id INTEGER,
       action TEXT NOT NULL,
       target TEXT,
       ip TEXT,
       user_agent TEXT,
       meta JSONB,
       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log (created_at DESC)`,

    // ── Orders: checkout (shipping + sandbox payment) and shipment tracking ──
    `CREATE TABLE IF NOT EXISTS orders (
       id               SERIAL PRIMARY KEY,
       order_number     VARCHAR(30) UNIQUE NOT NULL,
       ticket_id        INTEGER NOT NULL UNIQUE REFERENCES tickets(id) ON DELETE CASCADE,
       reply_id         INTEGER REFERENCES supplier_replies(id) ON DELETE SET NULL,
       supplier_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
       customer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
       option_number    INT NOT NULL,
       amount           NUMERIC(12,2) NOT NULL,
       supplier_price   NUMERIC(12,2),
       delivery_days    INT,
       status           VARCHAR(30) NOT NULL DEFAULT 'pending_payment'
                          CHECK (status IN ('pending_payment','paid','preparing','packed','shipped',
                                            'out_for_delivery','delivered','completed','cancelled')),
       ship_name        VARCHAR(120) NOT NULL,
       ship_phone       VARCHAR(30)  NOT NULL,
       ship_address1    VARCHAR(200) NOT NULL,
       ship_address2    VARCHAR(200),
       ship_city        VARCHAR(80)  NOT NULL,
       ship_district    VARCHAR(40)  NOT NULL,
       ship_postal_code VARCHAR(10)  NOT NULL,
       ship_notes       VARCHAR(500),
       payment_status   VARCHAR(20) NOT NULL DEFAULT 'unpaid'
                          CHECK (payment_status IN ('unpaid','paid','refunded')),
       payment_ref      VARCHAR(40),
       card_brand       VARCHAR(20),
       card_last4       CHAR(4),
       paid_at          TIMESTAMPTZ,
       courier_name     VARCHAR(100),
       tracking_number  VARCHAR(100),
       created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
       updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_orders_supplier ON orders (supplier_id)`,
    `CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders (customer_user_id)`,
    `CREATE TABLE IF NOT EXISTS order_events (
       id         BIGSERIAL PRIMARY KEY,
       order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
       status     VARCHAR(30) NOT NULL,
       note       TEXT,
       actor_role VARCHAR(20) NOT NULL,
       actor_id   INTEGER,
       created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,
    `CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events (order_id, created_at)`,
  ];
  for (const sql of migrations) {
    await pool.query(sql);
  }
  console.log('[migrations] All migrations applied');
}

// Refuse to start with a missing/short JWT secret
jwtSecret();
if ((process.env.JWT_SECRET || '').length < 64) {
  console.warn('[security] JWT_SECRET is shorter than 64 characters — generate a longer one for production.');
}

const app = express();
const PORT = process.env.PORT || 3001;
const UPLOAD_DIR = process.env.UPLOAD_DIR || './uploads';
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

// Ensure upload directory exists on startup
fs.mkdirSync(path.join(UPLOAD_DIR, 'replies'), { recursive: true });

// Number of reverse proxies in front of the app (e.g. 1 for Nginx/Render/Railway). Must match the
// real deployment, otherwise clients can spoof X-Forwarded-For and dodge the rate limits (F-15).
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      ...helmet.contentSecurityPolicy.getDefaultDirectives(),
      'img-src': ["'self'", 'blob:', 'data:', 'https:'],
      'object-src': ["'none'"],
      'frame-ancestors': ["'none'"],
    },
  },
  // Selection links carry a token in the URL — never leak it in the Referer header
  referrerPolicy: { policy: 'no-referrer' },
  strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
}));
app.use((_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
});
app.use(cors({
  origin: FRONTEND_URL,
  credentials: true,
}));
app.use(cookieParser());
app.use(express.json({ limit: '100kb' }));

/**
 * CSRF defence in depth (C-07): the session cookie is SameSite=Strict, and every state-changing
 * API request must also carry the X-Requested-With header (a cross-site form cannot set it, and
 * CORS blocks cross-origin scripts from sending it).
 */
app.use('/api', (req: Request, res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') {
    res.status(403).json({ error: 'Missing request header' });
    return;
  }
  next();
});

const ticketLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many requests, please try again later.' },
});

// Supplier images are served only to logged-in admins / the owning supplier (no public /uploads folder)
app.use(fileRoutes);

app.use('/api/auth', authRoutes);
app.use('/api/tickets', ticketLimiter, ticketRoutes);
app.use('/api/supplier', supplierRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/customer', customerRoutes);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Unknown API routes: JSON 404 (never fall through to the SPA)
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (process.env.NODE_ENV === 'production') {
  const frontendDist = path.join(__dirname, '../../frontend/dist');
  app.use(express.static(frontendDist));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

/**
 * Global error handler (F-09 / A-05): never leak stack traces, SQL or file paths.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: 'Request too large' });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON' });
    return;
  }
  if (err?.name === 'MulterError') {
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Image is too large (max 5 MB)' : 'Invalid upload' });
    return;
  }
  // Invalid integer ids etc. from PostgreSQL (22P02 invalid_text_representation, 22003 out of range)
  if (err?.code === '22P02' || err?.code === '22003') {
    res.status(400).json({ error: 'Invalid input' });
    return;
  }
  const status = Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500;
  if (status === 500) console.error(`[error] ${req.method} ${req.path}:`, err?.message || err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message || 'Bad request' });
});

process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled rejection:', (reason as Error)?.message || reason);
});

runMigrations()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[migrations] Failed to run migrations:', err.message);
    process.exit(1);
  });

export default app;
