import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data deve estar no formato yyyy-MM-dd');

const financeSummarySchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
});

export type IFinanceSummaryQuery = z.infer<typeof financeSummarySchema>;

export const financeSummaryValidator = validateRequest({
  query: financeSummarySchema,
});
