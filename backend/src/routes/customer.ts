import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/requireRole';
import {
  getMyTickets,
  getMyTicket,
  selectOption,
  getProfile,
  updateProfile,
} from '../controllers/customerController';

const router = Router();

router.use(authenticate, requireRole('customer'));

// (Deactivated/deleted accounts are rejected by authenticate() itself for every role.)

router.get('/tickets', getMyTickets);
router.get('/tickets/:id', getMyTicket);
router.post('/tickets/:id/select', selectOption);
router.get('/profile', getProfile);
router.patch('/profile', updateProfile);

export default router;
