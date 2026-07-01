import { addDays, parseISO, format as fmtDate } from 'date-fns';
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';

import AppError from '@app/errors/AppError';
import { round2 } from '@app/utils/paymentHelpers';

export const TZ = 'Europe/Lisbon';

export type Bucket = 'hour' | 'day';

export interface FinanceRange {
  from: Date;
  to: Date;
  bucket: Bucket;
}

// 00:00 (Lisboa) do dia `yyyy-MM-dd`, como instante UTC.
function localDayStartUtc(dateStr: string): Date {
  return fromZonedTime(`${dateStr}T00:00:00`, TZ);
}

export function resolveRange(
  from?: string,
  to?: string,
  now: Date = new Date()
): FinanceRange {
  const today = formatInTimeZone(now, TZ, 'yyyy-MM-dd');

  const fromStr = from ?? to ?? today;
  const toBase = to ?? from ?? today;
  const toExclusive = fmtDate(addDays(parseISO(toBase), 1), 'yyyy-MM-dd');

  const fromDate = localDayStartUtc(fromStr);
  const toDate = localDayStartUtc(toExclusive);

  if (Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())) {
    throw new AppError('Datas inválidas');
  }
  if (fromDate >= toDate) {
    throw new AppError('Intervalo inválido: "from" depois de "to"');
  }

  const days = Math.round(
    (toDate.getTime() - fromDate.getTime()) / (24 * 3600 * 1000)
  );
  const bucket: Bucket = days <= 1 ? 'hour' : 'day';

  return { from: fromDate, to: toDate, bucket };
}

export function bucketKey(date: Date, bucket: Bucket): string {
  return formatInTimeZone(
    date,
    TZ,
    bucket === 'hour' ? "yyyy-MM-dd'T'HH:00" : 'yyyy-MM-dd'
  );
}

export interface PaymentLike {
  amount: number;
  mode: 'Cash' | 'Online';
  received: number | null;
  change: number | null;
  admin_id: string | null;
  created_at: Date;
}

export interface Kpis {
  revenue: number;
  count: number;
  averageTicket: number;
  cash: { amount: number; count: number };
  online: { amount: number; count: number };
}

export interface SeriesPoint {
  bucket: string;
  revenue: number;
}

// Lista ordenada de todos os buckets em [from, to).
function bucketKeys(range: FinanceRange): string[] {
  const step = range.bucket === 'hour' ? 3600 * 1000 : 24 * 3600 * 1000;
  const keys: string[] = [];
  for (let t = range.from.getTime(); t < range.to.getTime(); t += step) {
    keys.push(bucketKey(new Date(t), range.bucket));
  }
  return [...new Set(keys)];
}

export function summarizePayments(
  payments: PaymentLike[],
  range: FinanceRange
): { kpis: Kpis; series: SeriesPoint[] } {
  const revenue = round2(payments.reduce((acc, p) => acc + p.amount, 0));
  const count = payments.length;

  const cashList = payments.filter((p) => p.mode === 'Cash');
  const onlineList = payments.filter((p) => p.mode === 'Online');

  const kpis: Kpis = {
    revenue,
    count,
    averageTicket: count === 0 ? 0 : round2(revenue / count),
    cash: {
      amount: round2(cashList.reduce((a, p) => a + p.amount, 0)),
      count: cashList.length,
    },
    online: {
      amount: round2(onlineList.reduce((a, p) => a + p.amount, 0)),
      count: onlineList.length,
    },
  };

  const totals = new Map<string, number>();
  for (const p of payments) {
    const key = bucketKey(p.created_at, range.bucket);
    totals.set(key, (totals.get(key) ?? 0) + p.amount);
  }

  const series: SeriesPoint[] = bucketKeys(range).map((bucket) => ({
    bucket,
    revenue: round2(totals.get(bucket) ?? 0),
  }));

  return { kpis, series };
}
