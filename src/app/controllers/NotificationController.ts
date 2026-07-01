import { Request, Response } from 'express';

import AppError from '@app/errors/AppError';
import prisma from '@app/lib/prisma';
import {
  formatNotificationForSocket,
  formatNotificationForPush,
} from '@app/utils/notificationHelpers';
import { notifyClientSocket } from '@app/websocket';
import { notifyClientPush } from '@app/utils/pushNotifications';
import { ICreateNotification } from '@app/validators/notification';

class NotificationController {
  async create(req: Request, res: Response) {
    const { order_id, message } = req.body as ICreateNotification;
    const admin_id = req.user.id;

    const order = await prisma.order.findUnique({
      where: { id: order_id },
      select: { user_id: true, order_number: true },
    });

    if (!order) throw new AppError('Pedido não encontrado', 404);

    const notification = await prisma.notification.create({
      data: { user_id: order.user_id, order_id, admin_id, message },
    });

    const payload = formatNotificationForSocket(
      notification,
      order.order_number
    );

    await notifyClientSocket({ user_id: order.user_id, notification: payload });

    const pushPayload = formatNotificationForPush(
      notification,
      order.order_number
    );
    await notifyClientPush({ user_id: order.user_id, payload: pushPayload });

    return res.json(payload);
  }

  async list(req: Request, res: Response) {
    const user_id = req.user.id;

    const items = await prisma.notification.findMany({
      where: { user_id },
      orderBy: { created_at: 'desc' },
      include: { order: { select: { order_number: true } } },
    });

    return res.json(
      items.map((n) => ({
        id: n.id,
        message: n.message,
        read: n.read,
        created_at: n.created_at,
        order_number: n.order.order_number,
      }))
    );
  }

  async markRead(req: Request, res: Response) {
    const user_id = req.user.id;

    const result = await prisma.notification.updateMany({
      where: { user_id, read: false },
      data: { read: true },
    });

    return res.json({ updated: result.count });
  }
}

export default new NotificationController();
