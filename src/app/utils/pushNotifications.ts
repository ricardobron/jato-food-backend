import webpush from 'web-push';

import prisma from '@app/lib/prisma';
import { NotificationPushPayload } from '@app/utils/notificationHelpers';

webpush.setVapidDetails(
  process.env.VAPID_SUBJECT as string,
  process.env.VAPID_PUBLIC_KEY as string,
  process.env.VAPID_PRIVATE_KEY as string
);

interface INotifyClientPush {
  user_id: string;
  payload: NotificationPushPayload;
}

export const notifyClientPush = async ({
  user_id,
  payload,
}: INotifyClientPush): Promise<void> => {
  const subscriptions = await prisma.pushSubscription.findMany({
    where: { user_id },
  });

  const body = JSON.stringify(payload);

  await Promise.allSettled(
    subscriptions.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          body
        );
      } catch (err: any) {
        if (err?.statusCode === 410 || err?.statusCode === 404) {
          await prisma.pushSubscription.delete({
            where: { endpoint: sub.endpoint },
          });
        }
      }
    })
  );
};
