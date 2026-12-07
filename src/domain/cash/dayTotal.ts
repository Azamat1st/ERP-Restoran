// Итог дня Маркета (R17, часть A2B решение 7): та же смена с `entry_mode = 'day_total'` — две суммы без пересчётов, второго, Z и недостачи.
// Деньги — те же `prepareLines` / `buildMovements` / `postMoneyMovements`, что у сдачи смены: второго пути денег нет.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { dailyReports, shiftLines, shifts } from '@/db/schema';
import { autoClose } from '@/domain/alerts';
import { catchFailure, fail } from '@/domain/ledger/failure';
import { assertPeriodOpen, postMoneyMovements } from '@/domain/money';
import { err, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Ctx, Id, LocalDate, Result } from '@/domain/platform/types';
import { lineRow } from './close';
import { reviseShiftTx, type ReviseResult } from './control/revise';
import { overdueKey } from './control/overdue';
import { dayTotalAmounts, dayTotalLines } from './dayTotalLines';
import { buildMovements, prepareLines } from './lines';
import { businessTodayOf, canWork, loadPoint, refreshReportStatus, reportKey } from './shared';

const uuid = z.uuid('errors.field.invalid');
const schema = z.object({
  idempotencyKey: uuid, locationId: uuid, businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'errors.field.invalid'),
  ...dayTotalAmounts,
  /** Время по телефону: момент нажатия «Сдать итог». */
  clientSubmittedAt: z.iso.datetime({ offset: true }).nullish(),
});
const reviseSchema = z.object({
  idempotencyKey: uuid, shiftId: uuid, reason: z.string().trim().min(3, 'cashctl.err.reasonShort').max(500),
  ...dayTotalAmounts,
  /** Разрешение учредителя на правку закрытого отчёта (`requestReportEdit` → `decideClosedEdit`). */
  closedEditId: uuid.nullish(),
});

export type DayTotalResult = { shiftId: Id; reportId: Id; reportStatus: 'draft' | 'submitted' };

const fieldError = (field: string, key: string) => err('VALIDATION', 'errors.validation', { fields: { [field]: key } });

/** Повтор ключа: того же автора — тот же итог с `replayed`, чужого — CONFLICT. Нет смены с ключом — `null`. */
async function replayOf(tx: Tx, ctx: Ctx, key: Id): Promise<Result<DayTotalResult> | null> {
  const [replay] = await tx.select().from(shifts).where(eq(shifts.idempotencyKey, key));
  if (!replay) return null;
  if (replay.openedBy !== ctx.actor.userId) return err('CONFLICT', 'ledger.idempotencyKeyTaken');
  const [rep] = await tx.select({ status: dailyReports.status }).from(dailyReports).where(eq(dailyReports.id, replay.reportId));
  return { ok: true as const, replayed: true, data: { shiftId: replay.id, reportId: replay.reportId, reportStatus: rep.status === 'draft' ? 'draft' : 'submitted' } };
}

/**
 * Сдаёт итог дня точки в режиме `day_total` (Маркет без ККТ): смена `single` сразу `submitted`, строки `revenue_cash` / `revenue_card`,
 * деньги в кассу точки и «в пути» терминала, отчёт дня → `submitted`. Повтор ключа того же автора — тот же итог, `replayed`.
 */
export async function submitDayTotal(ctx: Ctx, input: z.input<typeof schema>): Promise<Result<DayTotalResult>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const s = parsed.data;
  if (!canWork(ctx, s.locationId)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const early = await replayOf(tx, ctx, s.idempotencyKey);
    if (early) return early;
    const point = await loadPoint(tx, s.locationId);
    if (!point) return err('NOT_FOUND', 'cash.err.pointNotFound');
    if (point.entryMode !== 'day_total') return err('CONFLICT', 'cash.dayTotal.err.fullMode');
    const businessDate = s.businessDate as LocalDate;
    if (businessDate > (await businessTodayOf(ctx.now))) return fieldError('businessDate', 'cash.err.futureDate');
    await assertPeriodOpen(tx, 'day', s.locationId, businessDate);
    const lines = await dayTotalLines(tx, s.locationId, s);
    if (!lines.ok) return lines;
    const shiftId: Id = randomUUID();
    const prepared = await prepareLines(tx, ctx, { shiftId, locationId: s.locationId, hasCashRegister: false, businessDate, lines: lines.data, requireZ: false });
    if (!prepared.ok) return prepared;
    // дальше — запись: отказ бросается, чтобы не оставить пустой отчёт дня
    await tx.insert(dailyReports).values({ locationId: s.locationId, businessDate, createdAt: ctx.now }).onConflictDoNothing();
    const [report] = await tx.select().from(dailyReports).where(reportKey(s.locationId, businessDate)).for('update');
    // повтор проверяется ещё раз под блокировкой отчёта: двойное нажатие ждёт первую запись и получает её итог, а не «смена уже есть»
    const replay = await replayOf(tx, ctx, s.idempotencyKey);
    // отчёт дня уже вставлен: чужой ключ бросается, чтобы откат не оставил пустой отчёт
    if (replay && !replay.ok) fail(replay.error.code, replay.error.messageKey);
    if (replay) return replay;
    if (report.status === 'checked' || report.status === 'closed') fail('CONFLICT', 'cash.err.reportLocked');
    const [existing] = await tx.select({ id: shifts.id }).from(shifts).where(eq(shifts.reportId, report.id)).limit(1);
    if (existing) fail('CONFLICT', 'cash.err.shiftExists');
    const revision = 1;
    await tx.insert(shifts).values({ id: shiftId, reportId: report.id, kind: 'single', status: 'submitted', entryMode: 'day_total', openedBy: ctx.actor.userId, openedAt: ctx.now,
      submittedAt: ctx.now, submittedBy: ctx.actor.userId, submitKey: s.idempotencyKey, idempotencyKey: s.idempotencyKey,
      clientSubmittedAt: s.clientSubmittedAt ? new Date(s.clientSubmittedAt) : null, createdAt: ctx.now });
    if (prepared.data.length > 0) await tx.insert(shiftLines).values(prepared.data.map((p) => lineRow(shiftId, revision, p, ctx.now)));
    const movements = await buildMovements(tx, { now: ctx.now, locationId: s.locationId, businessDate, prepared: prepared.data, gap: 0, closingDiff: 0 });
    if (movements.length > 0) await postMoneyMovements(tx, ctx, { source: { kind: 'shift', id: shiftId }, revision, lines: movements, allowOverdraft: true });
    const reportStatus = await refreshReportStatus(tx, { reportId: report.id, mode: point.shiftMode, now: ctx.now });
    if (reportStatus === 'submitted') await autoClose(tx, { dedupeKey: overdueKey(s.locationId, businessDate), reasonKey: 'cashctl.alert.submitted', at: ctx.now });
    return ok({ shiftId, reportId: report.id, reportStatus });
  }));
}

/**
 * «Исправить итог» (R17, решение 8): две суммы и причина → новая ревизия той же смены общим путём правки (`reviseShiftTx`).
 * Только смена `day_total`: полную смену (в том числе смены Маркета до выкатки) сервер отклоняет — её правят полной формой.
 */
export async function reviseDayTotal(ctx: Ctx, input: z.input<typeof reviseSchema>): Promise<Result<ReviseResult>> {
  const parsed = reviseSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { cash, card, cardByTerminal, ...s } = parsed.data;
  return catchFailure(() => withTx((tx) => reviseShiftTx(tx, ctx, s, { dayTotal: { cash, card, cardByTerminal } })));
}
