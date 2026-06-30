import { maskPhone } from '@app/utils/orderHelpers';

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
