// «Мёртвые души» (M-70): одинаковый телефон, карта или паспорт у двух живых карточек; выплата без смен в табеле.
// Тревога `dead_soul` — учредителям и гл. бухгалтеру. В данные тревоги идут только имена и код причины (`DeadSoulReason`; подпись — словарь `payroll.alert.reason`), значений телефона и карты нет.
import { and, eq, inArray, ne } from 'drizzle-orm';
import { alerts, employees } from '@/db/schema';
import { raise } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Id, SysCtx, Ctx } from '@/domain/platform/types';
import { businessToday, locationOfEmployee, monthOf } from './shared';
import type { DeadSoulReason } from './types';

const LIVE_STATUSES = ['pending', 'active'] as const;

/**
 * После приёма, правки или связи: ищет двойников и поднимает тревогу на каждую пару (субъект — карточка, по которой ищем, ключ
 * `dead_soul:<id>:<причина>:<другой>`). Возвращает число новых тревог.
 */
export async function detectDeadSouls(tx: Tx, ctx: Ctx | SysCtx, employeeId: Id): Promise<number> {
  const [me] = await tx.select().from(employees).where(eq(employees.id, employeeId));
  if (!me) return 0;
  const checks: { reason: DeadSoulReason; col: typeof employees.phoneNorm | typeof employees.cardHash | typeof employees.passportHash; value: string | null }[] = [
    { reason: 'phone', col: employees.phoneNorm, value: me.phoneNorm },
    { reason: 'card', col: employees.cardHash, value: me.cardHash },
    { reason: 'passport', col: employees.passportHash, value: me.passportHash },
  ];
  const locationId = await locationOfEmployee(tx, me.id, monthOf(await businessToday(ctx.now)));
  let raised = 0;
  for (const c of checks) {
    if (!c.value) continue;
    const others = await tx.select({ id: employees.id, fullName: employees.fullName }).from(employees)
      .where(and(eq(c.col, c.value), ne(employees.id, me.id), inArray(employees.status, [...LIVE_STATUSES])));
    for (const other of others) {
      // пара поднимается один раз: если зеркальная тревога уже есть, вторую не заводим
      const [mirror] = await tx.select({ id: alerts.id }).from(alerts).where(eq(alerts.dedupeKey, `dead_soul:${other.id}:${c.reason}:${me.id}`));
      if (mirror) continue;
      const r = await raise(tx, { type: 'dead_soul', dedupeKey: `dead_soul:${me.id}:${c.reason}:${other.id}`, at: ctx.now, locationId,
        data: { employeeId: me.id, otherEmployeeId: other.id, employee: me.fullName, other: other.fullName, reason: c.reason } });
      if (r.created) raised += 1;
    }
  }
  return raised;
}

/** Для выплат (таск 19): сотрудник получает деньги за месяц, а смен в табеле нет. Ключ — на сотрудника и месяц. */
export async function raiseNoShiftsPayout(tx: Tx, ctx: Ctx | SysCtx, args: { employeeId: Id; month: string }): Promise<boolean> {
  const [me] = await tx.select({ id: employees.id, fullName: employees.fullName }).from(employees).where(eq(employees.id, args.employeeId));
  if (!me) return false;
  const locationId = await locationOfEmployee(tx, me.id, args.month);
  const r = await raise(tx, { type: 'dead_soul', dedupeKey: `dead_soul:${me.id}:no_shifts:${args.month}`, at: ctx.now, locationId,
    data: { employeeId: me.id, employee: me.fullName, reason: 'no_shifts' satisfies DeadSoulReason, month: args.month } });
  return r.created;
}
