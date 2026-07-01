import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';
import validator from 'validator';

const productItemSchema = z.object({
  id: z.string().min(1),
  quantity: z.number().positive(),
});

const createOrderAdminSchema = z.object({
  table_number: z.string().or(z.number()).transform(String),
  phone_number: z
    .string({ required_error: 'É necessário um número de telemóvel' })
    .refine((v) => validator.isMobilePhone(v, 'pt-PT'), {
      message: 'Número de telemóvel inválido',
    }),
  products: z.array(productItemSchema).min(1, 'Nenhum produto selecionado'),
});

const updateOrderItemsSchema = z.object({
  products: z.array(productItemSchema).min(1, 'Nenhum produto selecionado'),
});

const updateOrderStatusSchema = z.object({
  status: z.enum(['Preparing', 'Delivered', 'Paid']),
});

export type ICreateOrderAdmin = z.infer<typeof createOrderAdminSchema>;
export type IUpdateOrderItems = z.infer<typeof updateOrderItemsSchema>;
export type IUpdateOrderStatus = z.infer<typeof updateOrderStatusSchema>;

export const createOrderAdminValidator = validateRequest({
  body: createOrderAdminSchema,
});
export const updateOrderItemsValidator = validateRequest({
  body: updateOrderItemsSchema,
});
export const updateOrderStatusValidator = validateRequest({
  body: updateOrderStatusSchema,
});

const createPaymentSchema = z.object({
  order_item_ids: z
    .array(z.string().min(1))
    .min(1, 'Nenhum item selecionado'),
  mode: z.enum(['Cash', 'Online']),
  received: z.number().nonnegative().optional(),
});

export type ICreatePayment = z.infer<typeof createPaymentSchema>;

export const createPaymentValidator = validateRequest({
  body: createPaymentSchema,
});
