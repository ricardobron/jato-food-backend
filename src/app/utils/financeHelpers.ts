import { addDays, parseISO, format as fmtDate } from 'date-fns';
import { fromZonedTime, formatInTimeZone } from 'date-fns-tz';

import AppError from '@app/errors/AppError';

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
