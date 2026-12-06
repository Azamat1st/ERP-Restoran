// Закрытие отчётов дня по неделе банка (M-61): отчёты ИП за неделю становятся «закрытыми», день точки — закрытым периодом ядра.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { cardTerminals, cashRegisters, dailyReports, locationLegalEntities } from '@/db/schema';
import { closePeriod } from '@/domain/money';
import type { Tx } from '@/domain/platform';
import type { Id, SysCtx } from '@/domain/platform/types';
import { addDays } from './dates';

const WEEK_DAYS = 7;

/** Внутренняя: сданные и проверенные отчёты точек этих ИП за неделю → `closed` + закрытый день. Черновики не трогает. Возвращает число закрытых отчётов. */
export async function closeDailyReports(tx: Tx, sys: SysCtx, args: { weekStart: string; legalEntityIds: readonly Id[] }): Promise<number> {
  if (args.legalEntityIds.length === 0) return 0;
  // ИП точки — по привязке точки к ИП, а также по её терминалам и ККТ: точка без привязки, но с терминалом ИП, тоже закрывается.
  const entities = [...args.legalEntityIds];
  const locationIds = [
    ...(await tx.select({ id: locationLegalEntities.locationId }).from(locationLegalEntities).where(inArray(locationLegalEntities.legalEntityId, entities))),
    ...(await tx.select({ id: cardTerminals.locationId }).from(cardTerminals).where(inArray(cardTerminals.legalEntityId, entities))),
    ...(await tx.select({ id: cashRegisters.locationId }).from(cashRegisters).where(inArray(cashRegisters.legalEntityId, entities))),
  ].map((r) => r.id);
  if (locationIds.length === 0) return 0;
  const reports = await tx.select({ id: dailyReports.id, locationId: dailyReports.locationId, businessDate: dailyReports.businessDate }).from(dailyReports)
    .where(and(inArray(dailyReports.locationId, [...new Set(locationIds)]), sql`${dailyReports.businessDate} between ${args.weekStart}::date and ${addDays(args.weekStart, WEEK_DAYS - 1)}::date`,
      inArray(dailyReports.status, ['submitted', 'checked'])));
  for (const r of reports) {
    await tx.update(dailyReports).set({ status: 'closed' }).where(eq(dailyReports.id, r.id));
    await closePeriod(tx, sys, { kind: 'day', scopeKey: r.locationId, periodKey: r.businessDate });
  }
  return reports.length;
}
