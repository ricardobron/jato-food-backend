import { Request, Response } from 'express';

import prisma from '@app/lib/prisma';
import { ISubscribePush, IUnsubscribePush } from '@app/validators/push';

class PushController {
  async getPublicKey(req: Request, res: Response) {
    return res.json({ publicKey: process.env.VAPID_PUBLIC_KEY });
  }

  async subscribe(req: Request, res: Response) {
    const user_id = req.user.id;
    const { endpoint, keys } = req.body as ISubscribePush;

    await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { user_id, p256dh: keys.p256dh, auth: keys.auth },
      create: { user_id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
    });

    return res.status(201).json({ success: true });
  }

  async unsubscribe(req: Request, res: Response) {
    const user_id = req.user.id;
    const { endpoint } = req.body as IUnsubscribePush;

    await prisma.pushSubscription.deleteMany({
      where: { endpoint, user_id },
    });

    return res.json({ success: true });
  }
}

export default new PushController();
