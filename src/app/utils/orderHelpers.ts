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
      if (!match) return null;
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
