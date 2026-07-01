import {
  OrderStatus,
  Prisma,
  PrismaClient,
  Products,
  Tables,
  User,
} from '@prisma/client';

function pick<T>(arr: T[], index: number): T {
  return arr[index % arr.length];
}

const ORDER_STATUSES: OrderStatus[] = ['Preparing', 'Paid', 'Delivered'];

interface SeedDeps {
  users: User[];
  tables: Tables[];
  products: Products[];
}

export default async (
  prisma: PrismaClient,
  { users, tables, products }: SeedDeps,
): Promise<void> => {
  console.log('Orders + OrderItems');

  const existing = await prisma.order.count();
  if (existing > 0) return;

  // 8 orders, cada uma com 1-3 itens e uma transação associada.
  for (let i = 0; i < 8; i++) {
    const user = pick(users, i);
    const table = pick(tables, i);
    const itemCount = (i % 3) + 1;

    const items: Prisma.OrderItemCreateWithoutOrderInput[] = [];
    let total = 0;

    for (let j = 0; j < itemCount; j++) {
      const product = pick(products, i + j);
      const quantity = (j % 2) + 1;
      const price = product.price;
      total += price * quantity;

      items.push({
        price,
        quantity,
        checked: i % 2 === 0,
        product: { connect: { id: product.id } },
      });
    }

    await prisma.order.create({
      data: {
        order_number: 1000 + i,
        total: Number(total.toFixed(2)),
        status: pick(ORDER_STATUSES, i),
        user: { connect: { id: user.id } },
        table: { connect: { id: table.id } },
        order_items: { create: items },
      },
    });
  }
};
