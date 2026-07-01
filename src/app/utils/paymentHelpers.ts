import AppError from '@app/errors/AppError';
import { maskPhone } from '@app/utils/orderHelpers';

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function computePayment(
  items: { price: number; quantity: number }[],
  mode: 'Cash' | 'Online',
  received?: number
): { amount: number; change: number | null } {
  const amount = round2(
    items.reduce((acc, it) => acc + it.price * it.quantity, 0)
  );

  if (mode === 'Cash') {
    if (received === undefined || received < amount) {
      throw new AppError('Dinheiro recebido insuficiente');
    }
    return { amount, change: round2(received - amount) };
  }

  return { amount, change: null };
}

export function isOrderFullyPaid(items: { paid: boolean }[]): boolean {
  return items.length > 0 && items.every((it) => it.paid);
}

interface GroupRawItem {
  id: string;
  price: number;
  quantity: number;
  paid: boolean;
  product: { name: string };
}

interface GroupRawOrder {
  id: string;
  order_number: number;
  status: string;
  created_at: Date;
  table: { number: number };
  order_items: GroupRawItem[];
}

export function buildPaymentGroup(
  orders: GroupRawOrder[],
  phone: string | null | undefined
) {
  const activeOrders = orders.filter((o) =>
    o.order_items.some((it) => !it.paid)
  );

  const outstanding_total = round2(
    activeOrders.reduce(
      (acc, o) =>
        acc +
        o.order_items
          .filter((it) => !it.paid)
          .reduce((s, it) => s + it.price * it.quantity, 0),
      0
    )
  );

  return {
    phone_number: maskPhone(phone),
    outstanding_total,
    orders: activeOrders.map((o) => ({
      id: o.id,
      order_number: o.order_number,
      table: o.table.number,
      status: o.status,
      created_at: o.created_at,
      items: o.order_items.map((it) => ({
        id: it.id,
        name: it.product.name,
        price: it.price,
        quantity: it.quantity,
        paid: it.paid,
      })),
    })),
  };
}
