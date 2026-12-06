// Реестр видов тревог: заполняется один раз в initDomain() (правило 7).
import type { Tx } from '@/domain/platform';
import type { Ctx, Id, Role } from '@/domain/platform/types';
import { ALERT_POLICY, type AlertFieldDef, type AlertPolicy, type AlertType, type AlertView } from './types';

export type AlertActionDef = { id: string; labelKey: string; needsComment?: boolean; needsEmployee?: boolean;
  /** «Спросить …» — не закрывает, ждёт объяснения. */
  isAsk?: boolean; availableWhen?: (alert: AlertView) => boolean };
export type AlertTypeDef = { type: AlertType; actions: AlertActionDef[];
  /** Поля data для карточки; формат 'money' — денежное поле, его не получают роли без денег (§9). */
  fields?: AlertFieldDef[];
  /** Роли, которым приходит тревога; без значения — из ALERT_POLICY (M.3.9). */
  audience?: readonly Role[];
  /** Роли, которые нажимают кнопки (учредитель — всегда); без значения — из ALERT_POLICY. */
  resolvers?: readonly Role[];
  /** Роли из audience, которые видят тревогу только как ответственные; без значения — из ALERT_POLICY. */
  onlyResponsible?: readonly Role[];
  onAction?: (tx: Tx, ctx: Ctx, alert: AlertView, actionId: string, input: { comment: string | null; employeeUserId: Id | null }) => Promise<void> };

// Один реестр на процесс: Next собирает instrumentation (там зовётся initDomain) и обработчики запросов в разные бандлы
// с разными копиями модулей; без globalThis маршруты видели пустой реестр и raise падал («не зарегистрирован»).
const GLOBAL_KEY = '__erpAlertRegistry';
const scope = globalThis as unknown as Record<string, Map<string, AlertTypeDef> | undefined>;
const registry = scope[GLOBAL_KEY] ?? (scope[GLOBAL_KEY] = new Map<string, AlertTypeDef>());

export function registerAlertType(def: AlertTypeDef): void {
  if (registry.has(def.type)) throw new Error(`Вид тревоги «${def.type}» уже зарегистрирован`);
  registry.set(def.type, def);
}

export function alertTypeDef(type: string): AlertTypeDef | null {
  return registry.get(type) ?? null;
}

/** Получатели и решающие вида: объявление владельца сильнее таблицы по умолчанию. */
export function alertPolicyOf(type: string): AlertPolicy {
  const base = ALERT_POLICY[type as AlertType] ?? { audience: ['admin'], resolvers: [] };
  const def = registry.get(type);
  return { audience: def?.audience ?? base.audience, resolvers: def?.resolvers ?? base.resolvers, onlyResponsible: def?.onlyResponsible ?? base.onlyResponsible ?? [] };
}
