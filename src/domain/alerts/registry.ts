// Реестр видов тревог: заполняется один раз в initDomain() (правило 7).
import type { Tx } from '@/domain/platform';
import type { Ctx, Id } from '@/domain/platform/types';
import type { AlertFieldDef, AlertType, AlertView } from './types';

export type AlertActionDef = { id: string; labelKey: string; needsComment?: boolean; needsEmployee?: boolean;
  /** «Спросить …» — не закрывает, ждёт объяснения. */
  isAsk?: boolean; availableWhen?: (alert: AlertView) => boolean };
export type AlertTypeDef = { type: AlertType; actions: AlertActionDef[];
  /** Поля data для карточки; формат 'money' — денежное поле, его не получают роли без денег (§9). */
  fields?: AlertFieldDef[];
  onAction?: (tx: Tx, ctx: Ctx, alert: AlertView, actionId: string, input: { comment: string | null; employeeUserId: Id | null }) => Promise<void> };

const registry = new Map<string, AlertTypeDef>();

export function registerAlertType(def: AlertTypeDef): void {
  if (registry.has(def.type)) throw new Error(`Вид тревоги «${def.type}» уже зарегистрирован`);
  registry.set(def.type, def);
}

export function alertTypeDef(type: string): AlertTypeDef | null {
  return registry.get(type) ?? null;
}
