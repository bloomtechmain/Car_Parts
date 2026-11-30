import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/requireRole';
import {
  getMyTickets,
  getMyTicket,
  getProfile,
  updateProfile,
} from '../controllers/customerController';
import {
  checkout,
  payOrder,
  getMyOrders,
  getMyOrder,
  confirmReceived,
} from '../controllers/orderController';

const router = Router();

// Card attempts (sandbox gateway) — limit guessing
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: 'Too many payment attempts. Please try again later.' },
});

router.use(authenticate, requireRole('customer'));

// (Deactivated/deleted accounts are rejected by authenticate() itself for every role.)

router.get('/tickets', getMyTickets);
router.get('/tickets/:id', getMyTicket);
// Choose an option + shipping details → order awaiting payment (replaces the old direct "select")
router.post('/tickets/:id/checkout', checkout);

router.get('/orders', getMyOrders);
router.get('/orders/:id', getMyOrder);
router.post('/orders/:id/pay', paymentLimiter, payOrder);
router.post('/orders/:id/received', confirmReceived);

router.get('/profile', getProfile);
router.patch('/profile', updateProfile);

export default router;
