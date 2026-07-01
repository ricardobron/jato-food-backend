import { Router } from 'express';

import pushController from '@app/controllers/PushController';
import is from '@app/middlewares/ensureAuthenticated';
import {
  subscribePushValidator,
  unsubscribePushValidator,
} from '@app/validators/push';

const pushRouter = Router();

pushRouter.get(
  '/public-key',
  is(['USER', 'ADMIN']),
  pushController.getPublicKey
);

pushRouter.post(
  '/subscribe',
  is(['USER', 'ADMIN']),
  subscribePushValidator,
  pushController.subscribe
);

pushRouter.delete(
  '/subscribe',
  is(['USER', 'ADMIN']),
  unsubscribePushValidator,
  pushController.unsubscribe
);

export default pushRouter;
