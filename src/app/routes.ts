import { Router } from 'express';

import authRouter from '@app/routes/auth';
import userRouter from '@app/routes/user';
import orderRouter from '@app/routes/order';
import productRouter from '@app/routes/products';
import tableRouter from '@app/routes/table';
import financeRouter from '@app/routes/finance';
import notificationRouter from '@app/routes/notification';
import pushRouter from '@app/routes/push';

const routes = Router();

routes.use('/auth', authRouter);
routes.use('/order', orderRouter);
routes.use('/product', productRouter);
// routes.use('/user', userRouter);
routes.use('/table', tableRouter);
routes.use('/finance', financeRouter);
routes.use('/notification', notificationRouter);
routes.use('/push', pushRouter);

export default routes;
