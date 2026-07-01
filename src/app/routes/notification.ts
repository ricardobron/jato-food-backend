import { Router } from 'express';

import notificationController from '@app/controllers/NotificationController';
import is from '@app/middlewares/ensureAuthenticated';
import { createNotificationValidator } from '@app/validators/notification';

const notificationRouter = Router();

notificationRouter.post(
  '/',
  is(['ADMIN']),
  createNotificationValidator,
  notificationController.create
);
notificationRouter.get(
  '/',
  is(['USER', 'ADMIN']),
  notificationController.list
);
notificationRouter.patch(
  '/read',
  is(['USER', 'ADMIN']),
  notificationController.markRead
);

export default notificationRouter;
