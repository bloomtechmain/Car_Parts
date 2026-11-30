import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  login,
  logout,
  getMe,
  registerCustomer,
  registerSupplier,
  verifyEmail,
  resendVerification,
  mfaSetup,
  mfaEnable,
} from '../controllers/authController';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/requireRole';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: 'Too many attempts, please try again later.' },
});

// Sends emails — keep it tight
const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: { error: 'Too many emails requested. Please try again later.' },
});

router.post('/login', authLimiter, login);
router.post('/logout', logout);
router.post('/register', authLimiter, registerCustomer);
router.post('/register-supplier', authLimiter, registerSupplier);
router.post('/verify-email', authLimiter, verifyEmail);
router.post('/resend-verification', emailLimiter, authenticate, requireRole('customer'), resendVerification);
router.get('/me', authenticate, getMe);

// Admin two-step verification setup (reachable before MFA is enabled)
router.post('/mfa/setup', authLimiter, authenticate, requireRole('admin'), mfaSetup);
router.post('/mfa/enable', authLimiter, authenticate, requireRole('admin'), mfaEnable);

export default router;
