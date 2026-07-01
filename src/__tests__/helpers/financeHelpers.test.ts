import {
  resolveRange,
  bucketKey,
  summarizePayments,
  summarizeProducts,
} from '@app/utils/financeHelpers';
import { summarizeByTable } from '@app/utils/financeHelpers';
import { summarizeByAdmin } from '@app/utils/financeHelpers';
import { summarizeCashDrawer } from '@app/utils/financeHelpers';

describe('resolveRange', () => {
  // Lisbon em julho = UTC+1 (WEST). 00:00 local = 23:00 UTC do dia anterior.
  it('from/to explícitos: intervalo de um dia → bucket hour', () => {
    const r = resolveRange('2026-07-01', '2026-07-01');
    expect(r.from.toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-07-01T23:00:00.000Z');
    expect(r.bucket).toBe('hour');
  });

  it('intervalo de vários dias → bucket day', () => {
    const r = resolveRange('2026-07-01', '2026-07-07');
    expect(r.bucket).toBe('day');
    // 7 dias * 24h
    expect(r.to.getTime() - r.from.getTime()).toBe(7 * 24 * 3600 * 1000);
  });

  it('sem argumentos → hoje (usa now injetado)', () => {
    const now = new Date('2026-07-01T09:30:00.000Z');
    const r = resolveRange(undefined, undefined, now);
    expect(r.from.toISOString()).toBe('2026-06-30T23:00:00.000Z');
    expect(r.to.toISOString()).toBe('2026-07-01T23:00:00.000Z');
    expect(r.bucket).toBe('hour');
  });

  it('from depois de to → lança AppError', () => {
    expect(() => resolveRange('2026-07-08', '2026-07-01')).toThrow(
      'Intervalo inválido'
    );
  });

  it('data de calendário inválida → lança AppError', () => {
    expect(() => resolveRange('2026-02-30', '2026-02-30')).toThrow(
      'Datas inválidas'
    );
    expect(() => resolveRange(undefined, '2026-13-01')).toThrow(
      'Datas inválidas'
    );
  });
});

describe('bucketKey', () => {
  it('hour: rótulo em hora local de Lisboa', () => {
    // 10:00 UTC em julho = 11:00 Lisboa
    expect(bucketKey(new Date('2026-07-01T10:00:00Z'), 'hour')).toBe(
      '2026-07-01T11:00'
    );
  });

  it('day: rótulo em data local de Lisboa', () => {
    expect(bucketKey(new Date('2026-07-01T10:00:00Z'), 'day')).toBe(
      '2026-07-01'
    );
  });
});

describe('summarizePayments', () => {
  const range = resolveRange('2026-07-01', '2026-07-01'); // bucket hour, 24 buckets

  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 50, change: 20, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') }, // 11:00 Lisboa
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T10:30:00Z') }, // 11:00 Lisboa
  ];

  it('calcula KPIs (receita, count, ticket médio, split)', () => {
    const { kpis } = summarizePayments(payments, range);
    expect(kpis.revenue).toBe(50);
    expect(kpis.count).toBe(2);
    expect(kpis.averageTicket).toBe(25);
    expect(kpis.cash).toEqual({ amount: 30, count: 1 });
    expect(kpis.online).toEqual({ amount: 20, count: 1 });
  });

  it('ticket médio é 0 quando não há pagamentos', () => {
    const { kpis } = summarizePayments([], range);
    expect(kpis.revenue).toBe(0);
    expect(kpis.count).toBe(0);
    expect(kpis.averageTicket).toBe(0);
  });

  it('série contínua com buckets vazios a 0', () => {
    const { series } = summarizePayments(payments, range);
    expect(series).toHaveLength(24);
    const bucket11 = series.find((s) => s.bucket === '2026-07-01T11:00');
    expect(bucket11?.revenue).toBe(50);
    const bucket00 = series.find((s) => s.bucket === '2026-07-01T00:00');
    expect(bucket00?.revenue).toBe(0);
  });
});

describe('summarizeProducts', () => {
  const active = [
    { id: 'p1', name: 'Burger' },
    { id: 'p2', name: 'Sumo' }, // não vendido
  ];
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 8, quantity: 1, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o2', table: { number: 5 } } },
    // produto inativo mas vendido
    { price: 3, quantity: 4, product_id: 'p9', product: { name: 'Antigo' }, order: { id: 'o1', table: { number: 3 } } },
  ];

  it('soma quantidade e valor por produto', () => {
    const rows = summarizeProducts(paidItems, active);
    const burger = rows.find((r) => r.product_id === 'p1');
    expect(burger).toEqual({ product_id: 'p1', name: 'Burger', quantity: 3, revenue: 24 });
  });

  it('inclui produto ativo não vendido a 0', () => {
    const rows = summarizeProducts(paidItems, active);
    const sumo = rows.find((r) => r.product_id === 'p2');
    expect(sumo).toEqual({ product_id: 'p2', name: 'Sumo', quantity: 0, revenue: 0 });
  });

  it('inclui produto inativo mas vendido no período', () => {
    const rows = summarizeProducts(paidItems, active);
    expect(rows.find((r) => r.product_id === 'p9')?.revenue).toBe(12);
  });

  it('ordena por revenue desc e depois nome (0 no fim)', () => {
    const rows = summarizeProducts(paidItems, active);
    expect(rows.map((r) => r.product_id)).toEqual(['p1', 'p9', 'p2']);
  });
});

describe('summarizeByTable', () => {
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 3, quantity: 4, product_id: 'p9', product: { name: 'Antigo' }, order: { id: 'o1', table: { number: 3 } } },
    { price: 8, quantity: 1, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o2', table: { number: 5 } } },
  ];

  it('agrega receita e conta pedidos distintos por mesa', () => {
    const rows = summarizeByTable(paidItems);
    expect(rows).toEqual([
      { table_number: 3, revenue: 28, count: 1 },
      { table_number: 5, revenue: 8, count: 1 },
    ]);
  });
});

describe('summarizeByAdmin', () => {
  const admins = [
    { id: 'a1', email: 'ana@jato.pt' },
    { id: 'a2', email: 'rui@jato.pt' },
  ];
  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 30, change: 0, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
    { amount: 15, mode: 'Cash' as const, received: 15, change: 0, admin_id: null, created_at: new Date('2026-07-01T12:00:00Z') },
  ];

  it('agrega por admin com nome e conta', () => {
    const rows = summarizeByAdmin(payments, admins);
    expect(rows).toEqual([
      { admin_id: 'a1', name: 'ana@jato.pt', revenue: 50, count: 2 },
      { admin_id: null, name: '—', revenue: 15, count: 1 },
    ]);
  });
});

describe('summarizeCashDrawer', () => {
  const payments = [
    { amount: 30, mode: 'Cash' as const, received: 50, change: 20, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 15, mode: 'Cash' as const, received: 15, change: 0, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
    { amount: 20, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T12:00:00Z') },
  ];

  it('soma apenas Cash: expected/received/change', () => {
    const d = summarizeCashDrawer(payments);
    expect(d).toEqual({ expected: 45, received: 65, change: 20 });
    expect(d.received - d.change).toBe(d.expected);
  });
});

describe('invariante de reconciliação', () => {
  const range = resolveRange('2026-07-01', '2026-07-01');
  const paidItems = [
    { price: 8, quantity: 2, product_id: 'p1', product: { name: 'Burger' }, order: { id: 'o1', table: { number: 3 } } }, // 16
    { price: 3, quantity: 3, product_id: 'p2', product: { name: 'Sumo' }, order: { id: 'o2', table: { number: 5 } } }, // 9
  ];
  const payments = [
    { amount: 16, mode: 'Cash' as const, received: 20, change: 4, admin_id: 'a1', created_at: new Date('2026-07-01T10:00:00Z') },
    { amount: 9, mode: 'Online' as const, received: null, change: null, admin_id: 'a1', created_at: new Date('2026-07-01T11:00:00Z') },
  ];

  it('Σ produtos = receita = cash+online = Σ mesas', () => {
    const { kpis } = summarizePayments(payments, range);
    const products = summarizeProducts(paidItems, []);
    const tables = summarizeByTable(paidItems);
    const sumProducts = products.reduce((a, r) => a + r.revenue, 0);
    const sumTables = tables.reduce((a, r) => a + r.revenue, 0);

    expect(sumProducts).toBe(kpis.revenue);
    expect(kpis.cash.amount + kpis.online.amount).toBe(kpis.revenue);
    expect(sumTables).toBe(kpis.revenue);
  });

  it('reconcilia o fecho de gaveta com kpis.cash', () => {
    const { kpis } = summarizePayments(payments, range);
    const drawer = summarizeCashDrawer(payments);

    expect(drawer.expected).toBe(kpis.cash.amount);
    expect(drawer.received - drawer.change).toBe(drawer.expected);
  });
});
