import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const createNotificationSchema = z.object({
  order_id: z.string().min(1),
  message: z
    .string()
    .trim()
    .min(1, 'A mensagem não pode estar vazia')
    .max(300, 'A mensagem não pode exceder 300 caracteres'),
});

export type ICreateNotification = z.infer<typeof createNotificationSchema>;

export const createNotificationValidator = validateRequest({
  body: createNotificationSchema,
});
