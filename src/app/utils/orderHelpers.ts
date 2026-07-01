interface DbProduct {
  id: string;
  price: number;
}

interface RequestedProduct {
  id: string;
  quantity: number;
}

export function buildOrderItems(
  products: DbProduct[],
  requested: RequestedProduct[]
) {
  const items = products
    .map((product) => {
      const match = requested.find((r) => r.id === product.id);
      if (!match || match.quantity <= 0) return null;
      return {
        product_id: product.id,
        price: product.price,
        quantity: match.quantity,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const total = items.reduce((acc, it) => acc + it.price * it.quantity, 0);

  return { items, total };
}

interface RawOrderItem {
  id: string;
  price: number;
  quantity: number;
  checked?: boolean;
  paid: boolean;
  product: { name: string };
}

interface RawOrder {
  table: { number: number };
  user: { phone_number: string | null };
  order_items: RawOrderItem[];
  [key: string]: any;
}

export function formatOrderForSocket(order: RawOrder) {
  const { table, user, order_items, ...rest } = order;

  return {
    ...rest,
    table: table.number,
    phone_number: maskPhone(user?.phone_number),
    order_items: order_items.map((item) => ({
      id: item.id,
      name: item.product.name,
      price: item.price,
      quantity: item.quantity,
      checked: item.checked,
      paid: item.paid,
    })),
  };
}

export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';

  const digits = phone.trim();
  if (digits.length <= 2) return digits;

  const start = digits.slice(0, 2);

  if (digits.length <= 5) {
    return start + '•'.repeat(digits.length - 2);
  }

  const end = digits.slice(-3);
  const middleCount = digits.length - 5;

  return start + '•'.repeat(middleCount) + end;
}
