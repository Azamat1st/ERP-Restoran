// Тревога inventory_shortage (§11): «Списать», «Вина сотрудника» (выбор, по умолчанию — ответственный), «Принято» → resolveDiscrepancy.
import { alertActionLabelKey, type AlertActionDef, type AlertFieldDef, type AlertView } from '@/domain/alerts';
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import { findOpenInventoryDiscrepancy } from '@/domain/receiving/inventory';
import { resolveDiscrepancy } from '@/domain/receiving/resolve';
import type { DiscrepancyResolution } from '@/domain/receiving/types';

const RESOLUTION_BY_ACTION: Record<string, DiscrepancyResolution> = { write_off: 'write_off', employee_fault: 'employee_fault', accepted: 'accepted' };
const field = (key: string, format: AlertFieldDef['format']): AlertFieldDef => ({ key, labelKey: `movement.inventory.alert.field.${key}`, format });

export const INVENTORY_SHORTAGE_ACTIONS: AlertActionDef[] = [
  { id: 'write_off', labelKey: alertActionLabelKey('write_off') },
  { id: 'employee_fault', labelKey: alertActionLabelKey('employee_fault'), needsEmployee: true },
  { id: 'accepted', labelKey: alertActionLabelKey('accepted') },
];

/** Каждое поле data объявлено: суммы (money) вырезаются у ролей без денег; notBlind — настоящий true. */
export const INVENTORY_SHORTAGE_FIELDS: AlertFieldDef[] = [field('shortageLines', 'number'), field('surplusLines', 'number'),
  field('shortageValue', 'money'), field('surplusValue', 'money'), field('movementsDuringCount', 'number'), field('notBlind', 'text')];

/** Кнопка тревоги ставит метку на открытое расхождение инвентаризации; остаток не меняется (§9). */
export async function onInventoryShortageAction(tx: Tx, ctx: Ctx, alert: AlertView, actionId: string,
  input: { comment: string | null; employeeUserId: Id | null }): Promise<void> {
  const resolution = RESOLUTION_BY_ACTION[actionId];
  if (!resolution || !alert.document) return;
  const discrepancyId = await findOpenInventoryDiscrepancy(tx, { inventoryId: alert.document.id });
  if (!discrepancyId) return;
  const employee = resolution === 'employee_fault' ? (input.employeeUserId ?? alert.responsible?.userId ?? null) : null;
  await resolveDiscrepancy(tx, ctx, { discrepancyId, resolution, employeeUserId: employee, comment: input.comment });
}
