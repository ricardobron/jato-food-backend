import { maskPhone } from '@app/utils/orderHelpers';
import { buildOrderItems } from '@app/utils/orderHelpers';
import { formatOrderForSocket } from '@app/utils/orderHelpers';

describe('maskPhone', () => {
  it('mostra 2 primeiros e 3 últimos, resto •', () => {
    expect(maskPhone('912345789')).toBe('91••••789');
  });

  it('número com 6 dígitos: 2 + 1 mascarado + 3', () => {
    expect(maskPhone('123456')).toBe('12•456');
  });

  it('5 ou menos dígitos: mascara tudo após os 2 primeiros', () => {
    expect(maskPhone('12345')).toBe('12•••');
  });

  it('vazio/nulo devolve string vazia', () => {
    expect(maskPhone('')).toBe('');
    expect(maskPhone(null)).toBe('');
    expect(maskPhone(undefined)).toBe('');
  });
});

describe('buildOrderItems', () => {
  const dbProducts = [
    { id: 'a', price: 10 },
    { id: 'b', price: 2.5 },
  ];

  it('calcula total como price*quantity e monta itens', () => {
    const { items, total } = buildOrderItems(dbProducts, [
      { id: 'a', quantity: 2 },
      { id: 'b', quantity: 3 },
    ]);
    expect(total).toBe(27.5); // 10*2 + 2.5*3
    expect(items).toEqual([
      { product_id: 'a', price: 10, quantity: 2 },
      { product_id: 'b', price: 2.5, quantity: 3 },
    ]);
  });

  it('ignora produtos pedidos sem match na DB', () => {
    const { items, total } = buildOrderItems(dbProducts, [
      { id: 'a', quantity: 1 },
      { id: 'zzz', quantity: 9 },
    ]);
    expect(total).toBe(10);
    expect(items).toHaveLength(1);
  });

  it('ignora itens com quantidade zero ou negativa', () => {
    const { items, total } = buildOrderItems(dbProducts, [
      { id: 'a', quantity: 2 },
      { id: 'b', quantity: 0 },
    ]);
    expect(total).toBe(20); // só o item 'a'
    expect(items).toEqual([{ product_id: 'a', price: 10, quantity: 2 }]);
  });
});

describe('formatOrderForSocket', () => {
  const raw = {
    id: 'o1',
    order_number: 5,
    total: 20,
    user_id: 'u1',
    table_id: 't1',
    status: 'Preparing',
    created_at: new Date('2026-06-30T10:00:00Z'),
    updated_at: new Date('2026-06-30T10:00:00Z'),
    table: { number: 7 },
    user: { phone_number: '912345789' },
    order_items: [
      {
        id: 'i1',
        price: 10,
        quantity: 2,
        checked: false,
        paid: true,
        product: { name: 'Burger' },
      },
    ],
  };

  it('achata table, mascara telemóvel e formata itens', () => {
    const out = formatOrderForSocket(raw as any);
    expect(out.table).toBe(7);
    expect(out.phone_number).toBe('91••••789');
    expect(out.order_items).toEqual([
      { id: 'i1', name: 'Burger', price: 10, quantity: 2, checked: false, paid: true },
    ]);
    expect(out.id).toBe('o1');
  });
});
