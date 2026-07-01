import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const subscribePushSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

const unsubscribePushSchema = z.object({
  endpoint: z.string().url(),
});

export type ISubscribePush = z.infer<typeof subscribePushSchema>;
export type IUnsubscribePush = z.infer<typeof unsubscribePushSchema>;

export const subscribePushValidator = validateRequest({
  body: subscribePushSchema,
});

export const unsubscribePushValidator = validateRequest({
  body: unsubscribePushSchema,
});
