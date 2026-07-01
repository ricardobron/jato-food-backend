import { validateRequest } from 'zod-express-middleware';
import { z } from 'zod';

const dateOnly = z.string().date('Data deve ser uma data válida no formato yyyy-MM-dd');

const financeSummarySchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
});

export type IFinanceSummaryQuery = z.infer<typeof financeSummarySchema>;

export const financeSummaryValidator = validateRequest({
  query: financeSummarySchema,
});
