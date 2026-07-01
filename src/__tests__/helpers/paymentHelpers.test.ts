import { computePayment, isOrderFullyPaid } from '@app/utils/paymentHelpers';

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
