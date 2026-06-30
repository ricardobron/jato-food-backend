import { maskPhone } from '@app/utils/orderHelpers';
import { buildOrderItems } from '@app/utils/orderHelpers';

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
});
