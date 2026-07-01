import { computePayment, isOrderFullyPaid } from '@app/utils/paymentHelpers';
import { buildPaymentGroup } from '@app/utils/paymentHelpers';

describe('computePayment', () => {
  const items = [
    { price: 10, quantity: 2 },
    { price: 2.5, quantity: 3 },
  ];

  it('Cash: calcula amount e troco', () => {
    const out = computePayment(items, 'Cash', 50);
    expect(out.amount).toBe(27.5);
    expect(out.change).toBe(22.5);
  });

  it('Cash: recebido insuficiente lança erro', () => {
    expect(() => computePayment(items, 'Cash', 10)).toThrow(
      'Dinheiro recebido insuficiente'
    );
  });

  it('Cash sem recebido lança erro', () => {
    expect(() => computePayment(items, 'Cash')).toThrow(
      'Dinheiro recebido insuficiente'
    );
  });

  it('Online: change é null e ignora recebido', () => {
    const out = computePayment(items, 'Online');
    expect(out.amount).toBe(27.5);
    expect(out.change).toBeNull();
  });
});

describe('isOrderFullyPaid', () => {
  it('todos pagos → true', () => {
    expect(isOrderFullyPaid([{ paid: true }, { paid: true }])).toBe(true);
  });

  it('algum por pagar → false', () => {
    expect(isOrderFullyPaid([{ paid: true }, { paid: false }])).toBe(false);
  });

  it('sem itens → false', () => {
    expect(isOrderFullyPaid([])).toBe(false);
  });
});

describe('buildPaymentGroup', () => {
  const orders = [
    {
      id: 'o1',
      order_number: 1,
      status: 'Preparing',
      table: { number: 7 },
      order_items: [
        { id: 'i1', price: 10, quantity: 2, paid: false, product: { name: 'Burger' } },
        { id: 'i2', price: 2.5, quantity: 2, paid: true, product: { name: 'Bebida' } },
      ],
    },
    {
      id: 'o2',
      order_number: 2,
      status: 'Paid',
      table: { number: 3 },
      order_items: [
        { id: 'i3', price: 5, quantity: 1, paid: true, product: { name: 'Gelado' } },
      ],
    },
  ];

  it('mascara telemóvel, exclui pedidos totalmente pagos e soma só o que falta', () => {
    const group = buildPaymentGroup(orders as any, '912345789');
    expect(group.phone_number).toBe('91••••789');
    expect(group.outstanding_total).toBe(20); // só i1 (10*2); i2 pago; o2 excluído
    expect(group.orders).toHaveLength(1);
    expect(group.orders[0].id).toBe('o1');
    expect(group.orders[0].table).toBe(7);
    expect(group.orders[0].items).toEqual([
      { id: 'i1', name: 'Burger', price: 10, quantity: 2, paid: false },
      { id: 'i2', name: 'Bebida', price: 2.5, quantity: 2, paid: true },
    ]);
  });
});
