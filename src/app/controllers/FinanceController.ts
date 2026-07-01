import { Request, Response } from 'express';

import prisma from '@app/lib/prisma';
import {
  resolveRange,
  summarizePayments,
  summarizeProducts,
  summarizeByTable,
  summarizeByAdmin,
  summarizeCashDrawer,
} from '@app/utils/financeHelpers';
import { IFinanceSummaryQuery } from '@app/validators/finance';

class FinanceController {
  async summary(req: Request, res: Response) {
    const { from, to } = req.query as IFinanceSummaryQuery;

    const range = resolveRange(from, to);

    const payments = await prisma.payment.findMany({
      where: { created_at: { gte: range.from, lt: range.to } },
      include: {
        paid_items: {
          include: {
            product: { select: { name: true } },
            order: { include: { table: { select: { number: true } } } },
          },
        },
      },
    });

    const [activeProducts, admins] = await Promise.all([
      prisma.products.findMany({
        where: { active: true },
        select: { id: true, name: true },
      }),
      prisma.user.findMany({
        where: { role: 'ADMIN' },
        select: { id: true, email: true },
      }),
    ]);

    const paidItems = payments.flatMap((p) =>
      p.paid_items.map((it) => ({
        price: it.price,
        quantity: it.quantity,
        product_id: it.product_id,
        product: { name: it.product.name },
        order: { id: it.order_id, table: { number: it.order.table.number } },
      }))
    );

    const { kpis, series } = summarizePayments(payments, range);

    return res.json({
      range: {
        from: range.from.toISOString(),
        to: range.to.toISOString(),
        bucket: range.bucket,
      },
      kpis,
      series,
      products: summarizeProducts(paidItems, activeProducts),
      byTable: summarizeByTable(paidItems),
      byAdmin: summarizeByAdmin(payments, admins),
      cashDrawer: summarizeCashDrawer(payments),
    });
  }
}

export default new FinanceController();
