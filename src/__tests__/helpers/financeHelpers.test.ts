import { resolveRange, bucketKey } from '@app/utils/financeHelpers';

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
