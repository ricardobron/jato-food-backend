import { Router } from 'express';

import financeController from '@app/controllers/FinanceController';
import is from '@app/middlewares/ensureAuthenticated';
import { financeSummaryValidator } from '@app/validators/finance';

const financeRouter = Router();

financeRouter.get(
  '/summary',
  is(['ADMIN']),
  financeSummaryValidator,
  financeController.summary
);

export default financeRouter;
