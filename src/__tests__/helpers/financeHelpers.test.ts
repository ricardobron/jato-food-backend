import {
  resolveRange,
  bucketKey,
  summarizePayments,
} from '@app/utils/financeHelpers';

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
