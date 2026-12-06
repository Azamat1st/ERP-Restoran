// Переучёт банковской выплаты зарплаты «авансом с карты» (M-82, ревью 19): строка выписки переразносится, движения обращаются и пишутся заново.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { bankLines } from '@/db/schema';
import { canWorkBank } from '@/domain/bank/access';
import { applyDecision, lastDecision, loadLine, type DecisionLinks } from '@/domain/bank/lines';
import { catchFailure } from '@/domain/ledger/failure';
import { err, ok, validationError, withTx } from '@/domain/platform';
import type { Ctx, Id, Result } from '@/domain/platform/types';
import { isMonth } from '../shared';

const uuid = z.uuid('errors.field.invalid');
const schema = z.object({ lineId: uuid, employeeId: uuid, month: z.string().refine(isMonth, 'errors.field.invalid') });

/**
 * Строка выписки, разнесённая как «Зарплата по ведомости», становится «Авансом с карты» официальному сотруднику своего ИП за месяц.
 * Право — работа с банком на ИП строки (чужое ИП — FORBIDDEN). Новая ревизия решения: прежние движения обращаются, остаток счёта не меняется.
 * Повтор с теми же сотрудником и месяцем — без изменений (`replayed`). Не-«зарплатная» строка — CONFLICT.
 */
export async function reclassifyAsCardAdvance(ctx: Ctx, input: z.input<typeof schema>): Promise<Result<{ lineId: Id; revision: number }>> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return validationError(parsed.error);
  const a = parsed.data;
  return catchFailure(() => withTx(async (tx) => {
    await tx.execute(sql`select id from ${bankLines} where ${bankLines.id} = ${a.lineId}::uuid for update`);
    const line = await loadLine(tx, a.lineId);
    if (!line) return err('NOT_FOUND');
    if (!canWorkBank(ctx.actor, line.legalEntityId)) return err('FORBIDDEN');
    const prev = await lastDecision(tx, line.id);
    const links = (prev?.links ?? {}) as DecisionLinks;
    if (prev?.status === 'posted' && prev.flow === 'salary_advance' && links.employeeId === a.employeeId && links.payrollMonth === a.month) {
      return { ok: true as const, replayed: true, data: { lineId: line.id, revision: prev.revision } };
    }
    if (prev?.status !== 'posted' || prev.flow !== 'salary_payout' || line.direction !== 'out') return err('CONFLICT', 'payroll.official.err.notSalaryPayout');
    await applyDecision(tx, ctx, line, { status: 'posted', flow: 'salary_advance', links: { employeeId: a.employeeId, payrollMonth: a.month }, note: 'reclassified_card_advance' });
    const next = await lastDecision(tx, line.id);
    return ok({ lineId: line.id, revision: next?.revision ?? 0 });
  }));
}
