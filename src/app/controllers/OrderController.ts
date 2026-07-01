import AppError from '@app/errors/AppError';
import prisma from '@app/lib/prisma';
import {
  buildOrderItems,
  formatOrderForSocket,
} from '@app/utils/orderHelpers';
import {
  buildPaymentGroup,
  computePayment,
} from '@app/utils/paymentHelpers';
import {
  ICreateOrderAdmin,
  IUpdateOrderItems,
  IUpdateOrderStatus,
  ICreatePayment,
} from '@app/validators/order';
import {
  createOrderSocket,
  updateOrderSocket,
  paymentCreatedSocket,
} from '@app/websocket';
import { OrderStatus } from '@prisma/client';
import { Request, Response } from 'express';

interface IProductsOrder {
  id: string;
  quantity: number;
}

interface ICreateOrder {
  products: IProductsOrder[];
  table_number: string;
}

interface IUpdateOrder {
  status: OrderStatus;
}

class OrderController {
  async find(req: Request, res: Response) {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: req.user.id },
    });

    const response = await prisma.order.findMany({
      where: { ...(user.role === 'ADMIN' ? {} : { user_id: user.id }) },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    const formatedResponse = response.map((order) =>
      formatOrderForSocket(order as any)
    );

    return res.json(formatedResponse);
  }

  async create(req: Request, res: Response) {
    const { products, table_number } = req.body as ICreateOrder;
    const user_id = req.user.id;

    const productIds = products.map((pr) => pr.id);
    if (productIds.length === 0)
      throw new AppError('Nenhum produto selecionado');

    const allProducts = await prisma.products.findMany({
      where: { id: { in: productIds } },
      select: { id: true, price: true, name: true },
    });

    const { items, total } = buildOrderItems(allProducts, products);

    if (items.length === 0) throw new AppError('Nenhum produto válido');

    const lastOrder = await prisma.order.findFirst({
      orderBy: { created_at: 'desc' },
    });
    const lastOrderNumber = (lastOrder?.order_number || 0) + 1;

    const table = await prisma.tables.findFirstOrThrow({
      where: { number: Number(table_number) },
    });

    const { order_id } = await prisma.$transaction<{ order_id: string }>(
      async (tx) => {
        const order = await tx.order.create({
          data: {
            total,
            user_id,
            order_number: lastOrderNumber,
            table_id: table.id,
          },
        });

        await tx.orderItem.createMany({
          data: items.map((it) => ({ ...it, order_id: order.id })),
        });

        return { order_id: order.id };
      }
    );

    const createdOrder = await prisma.order.findFirstOrThrow({
      where: { id: order_id },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    await createOrderSocket({
      user_id,
      order: formatOrderForSocket(createdOrder as any) as any,
    });

    return res.send();
  }

  async createByAdmin(req: Request, res: Response) {
    const { products, table_number, phone_number } =
      req.body as ICreateOrderAdmin;

    let customer = await prisma.user.findFirst({
      where: { phone_number },
    });

    if (!customer) {
      customer = await prisma.user.create({
        data: { phone_number },
      });
    }

    const productIds = products.map((pr) => pr.id);

    const allProducts = await prisma.products.findMany({
      where: { id: { in: productIds } },
      select: { id: true, price: true, name: true },
    });

    const { items, total } = buildOrderItems(allProducts, products);

    if (items.length === 0) throw new AppError('Nenhum produto válido');

    const lastOrder = await prisma.order.findFirst({
      orderBy: { created_at: 'desc' },
    });
    const lastOrderNumber = (lastOrder?.order_number || 0) + 1;

    const table = await prisma.tables.findFirstOrThrow({
      where: { number: Number(table_number) },
    });

    const { order_id } = await prisma.$transaction<{ order_id: string }>(
      async (tx) => {
        const order = await tx.order.create({
          data: {
            total,
            user_id: customer!.id,
            order_number: lastOrderNumber,
            table_id: table.id,
          },
        });

        await tx.orderItem.createMany({
          data: items.map((it) => ({ ...it, order_id: order.id })),
        });

        return { order_id: order.id };
      }
    );

    const createdOrder = await prisma.order.findFirstOrThrow({
      where: { id: order_id },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    await createOrderSocket({
      user_id: customer.id,
      order: formatOrderForSocket(createdOrder as any) as any,
    });

    return res.send();
  }

  async updateItems(req: Request, res: Response) {
    const { id } = req.params;
    const { products } = req.body as IUpdateOrderItems;

    const existing = await prisma.order.findUniqueOrThrow({ where: { id } });

    if (existing.status === 'Paid') {
      throw new AppError('Não é possível editar um pedido pago');
    }

    const paidItems = await prisma.orderItem.count({
      where: { order_id: id, paid: true },
    });
    if (paidItems > 0) {
      throw new AppError('Não é possível editar um pedido com pagamentos');
    }

    const productIds = products.map((pr) => pr.id);
    const allProducts = await prisma.products.findMany({
      where: { id: { in: productIds } },
      select: { id: true, price: true, name: true },
    });

    const { items, total } = buildOrderItems(allProducts, products);
    if (items.length === 0) throw new AppError('Nenhum produto válido');

    await prisma.$transaction(async (tx) => {
      await tx.orderItem.deleteMany({ where: { order_id: id } });
      await tx.orderItem.createMany({
        data: items.map((it) => ({ ...it, order_id: id })),
      });
      await tx.order.update({ where: { id }, data: { total } });
    });

    const updated = await prisma.order.findUniqueOrThrow({
      where: { id },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    updateOrderSocket({
      user_id: updated.user_id,
      order: formatOrderForSocket(updated as any) as any,
    });

    return res.send();
  }

  async updateStatus(req: Request, res: Response) {
    const { id } = req.params;
    const { status } = req.body as IUpdateOrderStatus;

    const _order = await prisma.order.update({
      data: { status },
      where: { id },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    updateOrderSocket({
      user_id: _order.user_id,
      order: formatOrderForSocket(_order as any) as any,
    });

    return res.send();
  }

  async getPaymentGroup(req: Request, res: Response) {
    const { id } = req.params;

    const order = await prisma.order.findUniqueOrThrow({
      where: { id },
      include: { user: { select: { phone_number: true } } },
    });

    const orders = await prisma.order.findMany({
      where: { user_id: order.user_id },
      include: {
        table: true,
        order_items: { include: { product: true } },
      },
      orderBy: { created_at: 'asc' },
    });

    const group = buildPaymentGroup(orders as any, order.user.phone_number);

    return res.json(group);
  }

  async createPayment(req: Request, res: Response) {
    const { order_item_ids, mode, received } = req.body as ICreatePayment;
    const admin_id = req.user.id;

    const items = await prisma.orderItem.findMany({
      where: { id: { in: order_item_ids } },
    });

    if (items.length === 0) throw new AppError('Nenhum item selecionado');
    if (items.some((it) => it.paid)) {
      throw new AppError('Há itens já pagos na seleção');
    }

    const orderIds = [...new Set(items.map((it) => it.order_id))];
    const orders = await prisma.order.findMany({
      where: { id: { in: orderIds } },
    });

    const userIds = [...new Set(orders.map((o) => o.user_id))];
    if (userIds.length !== 1) {
      throw new AppError('Os itens pertencem a clientes diferentes');
    }
    const user_id = userIds[0];

    const { amount, change } = computePayment(items, mode, received);

    const createdPayment = await prisma.$transaction(async (tx) => {
      const payment = await tx.payment.create({
        data: {
          user_id,
          admin_id,
          mode,
          amount,
          received: mode === 'Cash' ? received : null,
          change,
        },
      });

      const updated = await tx.orderItem.updateMany({
        where: { id: { in: order_item_ids }, paid: false },
        data: { paid: true, payment_id: payment.id },
      });

      if (updated.count !== order_item_ids.length) {
        throw new AppError('Alguns itens já foram pagos ou não existem');
      }

      for (const orderId of orderIds) {
        const remaining = await tx.orderItem.count({
          where: { order_id: orderId, paid: false },
        });
        if (remaining === 0) {
          await tx.order.update({
            where: { id: orderId },
            data: { status: 'Paid' },
          });
        }
      }

      return { id: payment.id, created_at: payment.created_at };
    });

    for (const orderId of orderIds) {
      const updated = await prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        include: {
          table: true,
          user: { select: { phone_number: true } },
          order_items: { include: { product: true } },
        },
      });

      await updateOrderSocket({
        user_id: updated.user_id,
        order: formatOrderForSocket(updated as any) as any,
      });
    }

    paymentCreatedSocket({
      id: createdPayment.id,
      amount,
      mode,
      created_at: createdPayment.created_at,
    });

    return res.json({ amount, change });
  }

  async update(req: Request, res: Response) {
    const { id } = req.params;
    const { status } = req.body as IUpdateOrder;

    const _order = await prisma.order.update({
      data: { status },
      where: { id },
      include: {
        table: true,
        user: { select: { phone_number: true } },
        order_items: { include: { product: true } },
      },
    });

    updateOrderSocket({
      user_id: _order.user_id,
      order: formatOrderForSocket(_order as any) as any,
    });

    return res.send();
  }
}

export default new OrderController();
