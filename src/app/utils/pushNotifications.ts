import webpush from 'web-push';

import prisma from '@app/lib/prisma';
import { NotificationPushPayload } from '@app/utils/notificationHelpers';

const { VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;

if (VAPID_SUBJECT && VAPID_PUBLIC_KEY && VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  } catch (err) {
    console.error('Failed to initialize VAPID details for web-push', err);
  }
}

interface INotifyClientPush {
  user_id: string;
  payload: NotificationPushPayload;
}

export const notifyClientPush = async ({
  user_id,
  payload,
}: INotifyClientPush): Promise<void> => {
  try {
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
  } catch (err) {
    console.error('notifyClientPush failed', err);
  }
};
