import AppError from '@app/errors/AppError';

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
