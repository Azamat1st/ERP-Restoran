// Неделя банка (M-61): бухгалтеры по ИП закрывают неделю по своим ИП, главный бухгалтер — последним.
// Закрытие главным бухгалтером закрывает период ядра `bank_week` и отчёты дня этой недели.
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { bankWeekClosures, legalEntities, users } from '@/db/schema';
import { getSettings } from '@/domain/catalog';
import { closeDailyReports } from '@/domain/cash/closeWeek';
import { can } from '@/domain/identity/permissions';
import { catchFailure } from '@/domain/ledger/failure';
import { canWorkBank } from '../access';
import { assertPeriodOpen, closePeriod, findClosedPeriod } from '@/domain/money';
import { err, localDateIn, ok, validationError, withTx, type Tx } from '@/domain/platform';
import type { Actor, Ctx, Id, Result } from '@/domain/platform/types';
import { isWeekStart, weekEndOf } from './week';

const uuid = z.uuid('errors.field.invalid');
const closeSchema = z.object({ weekStart: z.string().refine(isWeekStart, 'bank.err.recon.weekStart'), legalEntityIds: z.array(uuid).max(50).optional() });
export type CloseBankWeekInput = z.input<typeof closeSchema>;
export type CloseBankWeekResult = { final: boolean; closedEntityIds: Id[]; reportsClosed: number };

export type WeekEntityStatus = { legalEntityId: Id; name: string; accountant: string | null; closed: boolean; closedAt: Date | null };
export type WeekStatus = { weekStart: string; weekEnd: string; ended: boolean; entities: WeekEntityStatus[]; finalClosed: boolean; allEntitiesClosed: boolean };

async function activeEntities(tx: Tx) {
  return tx.select({ id: legalEntities.id, name: legalEntities.name }).from(legalEntities).where(eq(legalEntities.isActive, true)).orderBy(legalEntities.name);
}

/** Статус недели: по каждому ИП — закрыт ли; бухгалтер по ИП видит только свои ИП. */
export async function readWeekStatus(tx: Tx, actor: Actor, weekStart: string, now: Date): Promise<WeekStatus> {
  const all = await activeEntities(tx);
  const visible = actor.role === 'ip_accountant' ? all.filter((e) => (actor.legalEntityIds ?? []).includes(e.id)) : all;
  const closures = await tx.select().from(bankWeekClosures).where(eq(bankWeekClosures.weekStart, weekStart));
  const accountants = await tx.select({ id: legalEntities.id, name: users.fullName }).from(legalEntities).leftJoin(users, eq(users.id, legalEntities.accountantUserId));
  const entities = visible.map((e) => {
    const c = closures.find((x) => x.legalEntityId === e.id);
    return { legalEntityId: e.id, name: e.name, accountant: accountants.find((a) => a.id === e.id)?.name ?? null, closed: Boolean(c), closedAt: c?.createdAt ?? null };
  });
  const today = localDateIn(now, (await getSettings()).timezone);
  const allClosed = all.every((e) => closures.some((c) => c.legalEntityId === e.id));
  return { weekStart, weekEnd: weekEndOf(weekStart), ended: weekEndOf(weekStart) < today, entities, finalClosed: Boolean(await findClosedPeriod(tx, 'bank_week', 'all', weekStart)), allEntitiesClosed: allClosed };
}

export async function getWeekStatus(ctx: Ctx, input: { weekStart: string }): Promise<Result<WeekStatus>> {
  if (!isWeekStart(input.weekStart)) return err('VALIDATION', 'bank.err.recon.weekStart');
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  return withTx(async (tx) => ok(await readWeekStatus(tx, ctx.actor, input.weekStart, ctx.now)));
}

/**
 * Команда. С `legalEntityIds` (или у бухгалтера по ИП — со своими ИП) закрывает неделю по этим ИП; чужое ИП — FORBIDDEN.
 * Без списка (гл. бухгалтер, учредитель) — последнее закрытие: все активные ИП уже закрыты; закрывает период `bank_week` и отчёты дня.
 * Повтор — без новых записей: у закрытой недели отвечает прежним итогом (`final: true`, `replayed`); закрыть по ИП уже закрытую неделю — CONFLICT периода.
 */
export async function closeBankWeek(ctx: Ctx, input: CloseBankWeekInput): Promise<Result<CloseBankWeekResult>> {
  const parsed = closeSchema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const { weekStart } = parsed.data;
  if (!canWorkBank(ctx.actor)) return err('FORBIDDEN');
  return catchFailure(() => withTx(async (tx) => {
    const status = await readWeekStatus(tx, { ...ctx.actor, role: 'admin' }, weekStart, ctx.now);
    if (!status.ended) return err('VALIDATION', 'bank.err.week.notEnded');
    const own = ctx.actor.role === 'ip_accountant';
    const ids = parsed.data.legalEntityIds ?? (own ? [...(ctx.actor.legalEntityIds ?? [])] : null);
    if (ids) {
      if (ids.length === 0) return err('VALIDATION', 'bank.err.week.noEntities');
      for (const id of ids) {
        if (!can(ctx.actor, 'bank.week.close', { legalEntityId: id })) return err('FORBIDDEN');
        if (!status.entities.some((e) => e.legalEntityId === id)) return err('NOT_FOUND');
      }
      await assertPeriodOpen(tx, 'bank_week', 'all', weekStart);
      await tx.insert(bankWeekClosures).values(ids.map((legalEntityId) => ({ weekStart, legalEntityId, userId: ctx.actor.userId, createdAt: ctx.now }))).onConflictDoNothing();
      return ok<CloseBankWeekResult>({ final: false, closedEntityIds: ids, reportsClosed: 0 });
    }
    if (ctx.actor.role !== 'chief_accountant' && ctx.actor.role !== 'admin') return err('FORBIDDEN');
    // повтор финального закрытия: тот же итог без новых записей (число закрытых отчётов при повторе не пересчитывается — 0)
    if (status.finalClosed) return { ok: true as const, replayed: true, data: { final: true, closedEntityIds: status.entities.map((e) => e.legalEntityId), reportsClosed: 0 } };
    const open = status.entities.filter((e) => !e.closed);
    if (open.length > 0) return err('VALIDATION', 'bank.err.week.entitiesOpen', { meta: { open: open.map((e) => e.name) } });
    await tx.insert(bankWeekClosures).values({ weekStart, legalEntityId: null, userId: ctx.actor.userId, createdAt: ctx.now }).onConflictDoNothing();
    await closePeriod(tx, ctx, { kind: 'bank_week', scopeKey: 'all', periodKey: weekStart });
    const reportsClosed = await closeDailyReports(tx, { now: ctx.now }, { weekStart, legalEntityIds: status.entities.map((e) => e.legalEntityId) });
    return ok<CloseBankWeekResult>({ final: true, closedEntityIds: status.entities.map((e) => e.legalEntityId), reportsClosed });
  }));
}
