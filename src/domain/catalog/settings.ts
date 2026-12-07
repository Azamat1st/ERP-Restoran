import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db/client';
import { settings } from '@/db/schema';
import { can } from '@/domain/identity/permissions';
import { DEFAULT_CURRENCY, DEFAULT_THRESHOLDS, DEFAULT_TIMEZONE, err, ok, validationError, withTx, type Thresholds } from '@/domain/platform';
import type { Ctx, Result } from '@/domain/platform/types';
import { forbidden } from './common';
import { currencySymbol, isValidTimezone, recordChange } from './internal';
import type { Settings } from './types';

const pct = z.number('errors.field.number').min(0, 'catalog.settings.percentRange').max(100, 'catalog.settings.percentRange');
const positive = z.number('errors.field.number').positive('catalog.settings.positive');
const kopecks = z.number('errors.field.number').int('errors.field.integer').min(0, 'errors.field.negative');
/** Проценты 0–100, дни, часы и минуты > 0 (§16). */
const thresholdsSchema = z.object({
  priceGrowthGoodsPct: pct, priceGrowthGoodsWindowDays: positive, priceGrowthMeatPct: pct, priceGrowthMeatWindowDays: positive,
  priceSanityFactor: z.number('errors.field.number').gt(1, 'catalog.settings.factorRange'), overTaskPct: pct,
  duplicateWindowDays: positive, duplicateNoNumberDays: positive, receiveDeadlineHours: positive,
  toleranceMeatSupplierPct: pct, toleranceMeatInternalPct: pct, toleranceWeightedPct: pct,
  receiptTotalTolerancePerLine: z.number('errors.field.number').int('errors.field.integer').min(0, 'errors.field.negative'),
  photoTimeWindowMinutes: positive, ownCancelWindowHours: positive, clockSkewFlagMinutes: positive, cuttingWasteTolerancePct: pct,
  // второй круг: деньги — целые копейки ≥ 0, дни и часы > 0, проценты 0–100
  cashDiscrepancyCommentMax: kopecks, reportDeadlineMinutes: positive, receiptPhotoMin: kopecks, discountNormPct: pct,
  managerCashLimit: kopecks, managerHandoverDays: positive, managerExpenseMax: kopecks, mainCashIssueApprovalMin: kopecks,
  founderPayoutBothMin: kopecks, cardReconTolerancePct: pct, cardReconToleranceAbs: kopecks, cardReconSearchDays: positive,
  statementGraceDays: positive, statementStaleDays: positive, otherIncomeTolerancePct: pct, paymentRequestFounderMin: kopecks,
  advanceIssueFounderMin: kopecks, advanceDefaultLimit: kopecks, advanceReportHours: positive, prepaymentCloseDays: positive,
  payrollAdvanceWarnPct: pct, timesheetCloseDay: positive, payrollAdjustFounderMin: kopecks, officialOffsetMaxPct: pct,
  defaultNormDays: positive, hrPatentPayDays: positive, hrExpiryDays: positive, mvdNoticeWorkDays: positive,
  revenueBelowPlanPct: pct, revenueVsWeekPct: pct, cashShareDevPts: pct, fotTargetPct: pct, productsTargetPct: pct,
  minReserve: kopecks, alertEscalationHours: positive,
}).partial().strict();
const updateSchema = z.object({
  timezone: z.string().refine(isValidTimezone, 'catalog.settings.timezoneInvalid').optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'catalog.settings.currencyInvalid').optional(),
  currencySymbol: z.string().trim().min(1, 'errors.field.required').max(5, 'errors.field.invalid').optional(),
  thresholds: thresholdsSchema.optional(),
});

const toSettings = (row: typeof settings.$inferSelect): Settings => ({
  timezone: row.timezone, currency: row.currencyCode, currencySymbol: row.currencySymbol,
  thresholds: { ...DEFAULT_THRESHOLDS, ...(row.thresholds as Partial<Thresholds>) },
});

/** Настройки бизнеса; до первого запуска — значения по умолчанию, пояс `DEFAULT_TIMEZONE` (R54). */
export async function getSettings(): Promise<Settings> {
  const [row] = await getDb().select().from(settings).where(eq(settings.id, 1));
  if (row) return toSettings(row);
  return { timezone: DEFAULT_TIMEZONE, currency: DEFAULT_CURRENCY.code, currencySymbol: DEFAULT_CURRENCY.symbol, thresholds: DEFAULT_THRESHOLDS };
}

export async function updateSettings(ctx: Ctx, input: Partial<Omit<Settings, 'thresholds'>> & { thresholds?: Partial<Thresholds> }): Promise<Result<Settings>> {
  if (!can(ctx.actor, 'settings.manage')) return forbidden();
  const parsed = updateSchema.safeParse(input ?? {});
  if (!parsed.success) return validationError(parsed.error);
  const data = parsed.data;
  return withTx(async (tx) => {
    const [row] = await tx.select().from(settings).where(eq(settings.id, 1)).for('update');
    if (!row) return err('SETUP_REQUIRED');
    const before = toSettings(row);
    const currency = data.currency ?? before.currency;
    const next: Settings = {
      timezone: data.timezone ?? before.timezone, currency,
      currencySymbol: data.currencySymbol ?? (data.currency && data.currency !== before.currency ? currencySymbol(currency) : before.currencySymbol),
      thresholds: { ...before.thresholds, ...data.thresholds },
    };
    await tx.update(settings).set({ timezone: next.timezone, currencyCode: next.currency, currencySymbol: next.currencySymbol,
      thresholds: next.thresholds, updatedAt: ctx.now, updatedBy: ctx.actor.userId }).where(eq(settings.id, 1));
    await recordChange(tx, { at: ctx.now, actorUserId: ctx.actor.userId, entity: 'settings', entityId: '1', action: 'update', before, after: next });
    return ok(next);
  });
}
