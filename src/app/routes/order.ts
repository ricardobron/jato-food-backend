import { Router } from 'express';

import orderController from '@app/controllers/OrderController';
import is from '@app/middlewares/ensureAuthenticated';
import {
  createOrderAdminValidator,
  createPaymentValidator,
  updateOrderItemsValidator,
  updateOrderStatusValidator,
} from '@app/validators/order';

const orderRouter = Router();

orderRouter.get('/', is(['USER', 'ADMIN']), orderController.find);
orderRouter.post('/', is(['USER', 'ADMIN']), orderController.create);
orderRouter.post(
  '/admin',
  is(['ADMIN']),
  createOrderAdminValidator,
  orderController.createByAdmin
);
orderRouter.patch(
  '/:id/items',
  is(['ADMIN']),
  updateOrderItemsValidator,
  orderController.updateItems
);
orderRouter.patch(
  '/:id/status',
  is(['ADMIN']),
  updateOrderStatusValidator,
  orderController.updateStatus
);
orderRouter.get(
  '/:id/payment-group',
  is(['ADMIN']),
  orderController.getPaymentGroup
);
orderRouter.post(
  '/payment',
  is(['ADMIN']),
  createPaymentValidator,
  orderController.createPayment
);
orderRouter.put('/:id', is(['ADMIN']), orderController.update);

export default orderRouter;
