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

  const fromParsed = parseISO(fromStr);
  const toParsed = parseISO(toBase);

  if (
    Number.isNaN(fromParsed.getTime()) ||
    Number.isNaN(toParsed.getTime())
  ) {
    throw new AppError('Datas inválidas');
  }

  const toExclusive = fmtDate(addDays(toParsed, 1), 'yyyy-MM-dd');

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

export interface PaidItemLike {
  price: number;
  quantity: number;
  product_id: string;
  product: { name: string };
  order: { id: string; table: { number: number } };
}

export interface ProductRow {
  product_id: string;
  name: string;
  quantity: number;
  revenue: number;
}

export function summarizeProducts(
  paidItems: PaidItemLike[],
  activeProducts: { id: string; name: string }[]
): ProductRow[] {
  const map = new Map<string, ProductRow>();

  for (const p of activeProducts) {
    map.set(p.id, { product_id: p.id, name: p.name, quantity: 0, revenue: 0 });
  }

  for (const it of paidItems) {
    const row =
      map.get(it.product_id) ??
      { product_id: it.product_id, name: it.product.name, quantity: 0, revenue: 0 };
    row.quantity = round2(row.quantity + it.quantity);
    row.revenue = round2(row.revenue + it.price * it.quantity);
    map.set(it.product_id, row);
  }

  return [...map.values()].sort(
    (a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name)
  );
}

export interface TableRow {
  table_number: number;
  revenue: number;
  count: number;
}

export function summarizeByTable(paidItems: PaidItemLike[]): TableRow[] {
  const map = new Map<number, { revenue: number; orders: Set<string> }>();

  for (const it of paidItems) {
    const n = it.order.table.number;
    const entry = map.get(n) ?? { revenue: 0, orders: new Set<string>() };
    entry.revenue = round2(entry.revenue + it.price * it.quantity);
    entry.orders.add(it.order.id);
    map.set(n, entry);
  }

  return [...map.entries()]
    .map(([table_number, e]) => ({
      table_number,
      revenue: e.revenue,
      count: e.orders.size,
    }))
    .sort((a, b) => b.revenue - a.revenue || a.table_number - b.table_number);
}

export interface AdminRow {
  admin_id: string | null;
  name: string;
  revenue: number;
  count: number;
}

export function summarizeByAdmin(
  payments: PaymentLike[],
  admins: { id: string; email: string | null }[]
): AdminRow[] {
  const names = new Map(admins.map((a) => [a.id, a.email ?? a.id]));
  const map = new Map<string, { revenue: number; count: number }>();

  for (const p of payments) {
    const key = p.admin_id ?? '__none__';
    const entry = map.get(key) ?? { revenue: 0, count: 0 };
    entry.revenue = round2(entry.revenue + p.amount);
    entry.count += 1;
    map.set(key, entry);
  }

  return [...map.entries()]
    .map(([key, e]) => ({
      admin_id: key === '__none__' ? null : key,
      name: key === '__none__' ? '—' : names.get(key) ?? key,
      revenue: e.revenue,
      count: e.count,
    }))
    .sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name));
}

export interface CashDrawer {
  expected: number;
  received: number;
  change: number;
}

export function summarizeCashDrawer(payments: PaymentLike[]): CashDrawer {
  const cash = payments.filter((p) => p.mode === 'Cash');
  return {
    expected: round2(cash.reduce((a, p) => a + p.amount, 0)),
    received: round2(cash.reduce((a, p) => a + (p.received ?? 0), 0)),
    change: round2(cash.reduce((a, p) => a + (p.change ?? 0), 0)),
  };
}
