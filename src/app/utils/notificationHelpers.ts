export interface NotificationSocketPayload {
  id: string;
  message: string;
  order_id: string;
  order_number: number;
  created_at: Date;
}

export function formatNotificationForSocket(
  n: { id: string; message: string; order_id: string; created_at: Date },
  order_number: number
): NotificationSocketPayload {
  return {
    id: n.id,
    message: n.message,
    order_id: n.order_id,
    order_number,
    created_at: n.created_at,
  };
}

export interface NotificationPushPayload {
  title: string;
  body: string;
  data: { order_number: number; notification_id: string };
}

export function formatNotificationForPush(
  n: { id: string; message: string },
  order_number: number
): NotificationPushPayload {
  return {
    title: 'JATO',
    body: n.message,
    data: { order_number, notification_id: n.id },
  };
}
