import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireRole, requireMfa, requireMainAdmin } from '../middleware/requireRole';
import {
  getTickets,
  getTicket,
  updateTicketStatus,
  updateReplyAdminPrice,
  sendOptionsToCustomer,
  getSuppliers,
  createSupplier,
  updateSupplier,
  deleteSupplier,
  getCustomers,
  getCustomerTickets,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getSupplierRequests,
  approveSupplierRequest,
  rejectSupplierRequest,
  getAuditLog,
} from '../controllers/adminController';
import { getAdminOrders, getAdminOrder, updateAdminOrderStatus } from '../controllers/orderController';

const router = Router();

// Every admin request: valid session + admin role + passed two-step verification (F-14)
router.use(authenticate, requireRole('admin'), requireMfa);

// Only the main system admin can view or manage system users (customers, suppliers, applications)
const main = requireMainAdmin;

router.get('/tickets', getTickets);
router.get('/tickets/:id', getTicket);
router.patch('/tickets/:id/status', updateTicketStatus);
router.patch('/tickets/:id/replies/:replyId', updateReplyAdminPrice);
router.post('/tickets/:id/send-options', sendOptionsToCustomer);

router.get('/orders', getAdminOrders);
router.get('/orders/:id', getAdminOrder);
router.post('/orders/:id/status', updateAdminOrderStatus);

router.get('/suppliers', main, getSuppliers);
router.post('/suppliers', main, createSupplier);
router.patch('/suppliers/:id', main, updateSupplier);
router.delete('/suppliers/:id', main, deleteSupplier);

router.get('/supplier-requests', main, getSupplierRequests);
router.post('/supplier-requests/:id/approve', main, approveSupplierRequest);
router.post('/supplier-requests/:id/reject', main, rejectSupplierRequest);

router.get('/customers', main, getCustomers);
router.post('/customers', main, createCustomer);
router.get('/customers/:id/tickets', main, getCustomerTickets);
router.patch('/customers/:id', main, updateCustomer);
router.delete('/customers/:id', main, deleteCustomer);

router.get('/audit-log', main, getAuditLog);

export default router;
